import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { startTestApp } from "./app.harness.js";
import type { TestApp, TestCaller } from "./app.harness.js";
import {
  createTenant,
  deleteTenants,
  enableFeatures,
  seedDriverLogin,
  seedMerchantRow,
  withTenantContext,
} from "./database.harness.js";

interface Parcel {
  readonly id: string;
  readonly trackingNumber: string;
  readonly merchantId: string;
  readonly senderName: string;
  readonly senderPhone: string;
}

/**
 * The parcels a merchant files for themselves, over HTTP
 * (docs/01-mvp-scope.md §4.2 #2.15, #2.16; invariant I24).
 */
describe("a merchant's own parcels over HTTP", () => {
  let app: TestApp;
  const tenants: string[] = [];
  let tenantId: string;
  let merchantId: string;
  let merchant: TestCaller;
  let owner: TestCaller;

  beforeAll(async () => {
    app = await startTestApp();
  }, 240_000);

  afterAll(async () => {
    await deleteTenants(app.database.migrator, tenants);
    await app.close();
  });

  beforeEach(async () => {
    tenantId = await createTenant(app.database.migrator, "parcels");
    tenants.push(tenantId);
    await enableFeatures(app.database.migrator, tenantId, ["COD_ENABLED"]);
    owner = { tenantId, roles: ["OWNER"], userId: randomUUID() };
    const created = await app.call<{ id: string }>(owner, "POST", "/v1/merchants", {
      name: "Boutique Yasmine",
      contactPhone: "+21671000001",
      pickupAddress: { rawInput: "4 rue de Marseille, Tunis", city: "Tunis", countryCode: "TN" },
    });
    expect(created.status).toBe(201);
    merchantId = created.body.id;
    merchant = { tenantId, roles: ["MERCHANT"], userId: randomUUID(), merchantId };
  });

  /** What the portal sends: the recipient and the parcel, nothing about the sender. */
  const parcel = (overrides: Record<string, unknown> = {}) => ({
    idempotencyKey: randomUUID(),
    recipientName: "Ahmed Ben Ali",
    recipientPhone: "+21622100001",
    destination: { rawInput: "12 avenue Hédi Chaker, Sfax", city: "Sfax", countryCode: "TN" },
    currency: "TND",
    codAmountMinor: 45_500,
    ...overrides,
  });

  it("takes the sender and the return address from the merchant's record", async () => {
    const { status, body } = await app.call<Parcel>(merchant, "POST", "/v1/shipments", parcel());
    expect(status).toBe(201);
    expect(body).toMatchObject({
      merchantId,
      senderName: "Boutique Yasmine",
      senderPhone: "+21671000001",
    });

    const [row] = await withTenantContext(
      app.database.migrator,
      tenantId,
      (sql) => sql<{ origin: string; leg: string; event: string }[]>`
        SELECT a.raw_input AS origin,
               (SELECT la.raw_input FROM shipment_legs l
                  JOIN addresses la ON la.id = l.from_address_id
                 WHERE l.shipment_id = s.id) AS leg,
               (SELECT o.payload ->> 'merchantId' FROM outbox o
                 WHERE o.aggregate_id = s.id AND o.event_type = 'shipment.created') AS event
          FROM shipments s JOIN addresses a ON a.id = s.origin_address_id
         WHERE s.id = ${body.id}`,
    );
    expect(row).toEqual({
      origin: "4 rue de Marseille, Tunis",
      leg: "4 rue de Marseille, Tunis",
      event: merchantId,
    });
  });

  it("lets the merchant send from somewhere else", async () => {
    const { body } = await app.call<Parcel>(
      merchant,
      "POST",
      "/v1/shipments",
      parcel({ origin: { rawInput: "Dépôt Ben Arous", countryCode: "TN" } }),
    );
    const detail = await app.call<{ origin: { rawInput: string } | null }>(
      merchant,
      "GET",
      `/v1/shipments/${body.id}`,
    );
    expect(detail.body.origin?.rawInput).toBe("Dépôt Ben Arous");
  });

  it("refuses rather than guessing when the merchant's record is incomplete", async () => {
    const bare = await seedMerchantRow(app.database.migrator, tenantId, "Sans adresse");
    const caller: TestCaller = { ...merchant, merchantId: bare };
    const noContact = await app.call<{ code: string }>(caller, "POST", "/v1/shipments", parcel());
    expect([noContact.status, noContact.body.code]).toEqual([422, "SENDER_CONTACT_REQUIRED"]);

    const noAddress = await app.call<{ code: string }>(
      caller,
      "POST",
      "/v1/shipments",
      parcel({ senderPhone: "+21671000002" }),
    );
    expect([noAddress.status, noAddress.body.code]).toEqual([422, "SENDER_ADDRESS_REQUIRED"]);

    const nobody = await app.call<{ code: string }>(owner, "POST", "/v1/shipments", parcel());
    expect([nobody.status, nobody.body.code]).toEqual([422, "SENDER_CONTACT_REQUIRED"]);
  });

  it("does not let a merchant put a parcel in a driver's custody", async () => {
    const { driverId } = await seedDriverLogin(app.database.migrator, tenantId);
    const { body } = await app.call<Parcel>(merchant, "POST", "/v1/shipments", parcel());
    const answer = await app.call(merchant, "POST", `/v1/shipments/${body.id}/pickup`, {
      idempotencyKey: randomUUID(),
      driverId,
    });
    expect(answer.status).toBe(403);
  });

  it("prints one label per box, and nothing at all for a rival's parcel", async () => {
    const mine = await app.call<Parcel>(
      merchant,
      "POST",
      "/v1/shipments",
      parcel({ parcelCount: 3 }),
    );
    const other = await app.call<Parcel>(merchant, "POST", "/v1/shipments", parcel());
    const url = (ids: string): string => `/v1/shipments/labels?ids=${ids}&locale=fr`;

    const printed = await app.call<string>(
      merchant,
      "GET",
      url(`${mine.body.id},${other.body.id}`),
    );
    expect(printed.status).toBe(200);
    expect(printed.headers["content-type"]).toContain("text/html");
    expect(printed.body.match(/<section class="label">/gu)).toHaveLength(4);
    expect(printed.body).toContain("3/3");
    // The street as well as the city: with only a typed address, the street was lost.
    expect(printed.body).toContain("<div>12 avenue Hédi Chaker</div>");
    expect(printed.body).toContain('<div class="city">Sfax</div>');
    expect(printed.body).toContain("45,500 TND");

    const rival = await seedMerchantRow(app.database.migrator, tenantId, "Concurrent");
    const refused = await app.call<{ code: string }>(
      { ...merchant, merchantId: rival },
      "GET",
      url(mine.body.id),
    );
    expect(refused.status).toBe(404);
    expect((await app.call(merchant, "GET", url("not-an-id"))).status).toBe(400);
  });

  it("offers a past recipient back with the address their last parcel went to", async () => {
    await app.call<Parcel>(merchant, "POST", "/v1/shipments", parcel());
    const book = await app.call<{ data: unknown[] }>(merchant, "GET", "/v1/address-book");
    expect(book.body.data).toEqual([
      expect.objectContaining({
        phone: "+21622100001",
        fullName: "Ahmed Ben Ali",
        totalShipments: 1,
        lastDestination: { street: "12 avenue Hédi Chaker", city: "Sfax" },
      }),
    ]);
  });
});
