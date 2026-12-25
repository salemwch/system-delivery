import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TrackingService } from "../src/modules/shipment/application/tracking.service.js";
import { ShipmentService } from "../src/modules/shipment/index.js";
import { TenantContext, asTenantId } from "../src/shared/database/tenant-context.js";
import { DatabaseService } from "../src/shared/database/index.js";
import { startTestApp } from "./app.harness.js";
import type { TestApp, TestCaller } from "./app.harness.js";
import {
  createTenant,
  deleteTenants,
  enableFeatures,
  seedDriverLogin,
  seedHub,
  seedMerchantRow,
  seedStaffUser,
  withTenantContext,
} from "./database.harness.js";
import type { DriverLogin } from "./database.harness.js";
import { tunisToday } from "./finance.harness.js";
import { parcelAtTheDoor } from "./parcel.harness.js";

/**
 * Rules a parcel lives under whoever touches it: who may still receive one, what
 * may still change, and who is written to about it (docs/02 §3.6, §3.19).
 */
describe("parcel rules over HTTP", () => {
  let app: TestApp;
  const tenants: string[] = [];
  let tenantId: string;
  let merchantId: string;
  let driver: DriverLogin;
  let owner: TestCaller;
  let dispatcher: TestCaller;

  beforeAll(async () => {
    app = await startTestApp();
  }, 240_000);

  afterAll(async () => {
    await deleteTenants(app.database.migrator, tenants);
    await app.close();
  });

  beforeEach(async () => {
    const { migrator } = app.database;
    tenantId = await createTenant(migrator, "rules");
    tenants.push(tenantId);
    await enableFeatures(migrator, tenantId, ["SMS_ENABLED", "COD_ENABLED", "MULTI_HUB_ENABLED"]);
    merchantId = await seedMerchantRow(migrator, tenantId, "Boutique Farah");
    driver = await seedDriverLogin(migrator, tenantId);
    owner = { tenantId, roles: ["OWNER"], userId: await seedStaffUser(migrator, tenantId) };
    dispatcher = {
      tenantId,
      roles: ["DISPATCHER"],
      userId: await seedStaffUser(migrator, tenantId),
    };
  });

  async function ok<T = Record<string, unknown>>(
    caller: TestCaller,
    method: "GET" | "POST",
    url: string,
    payload?: object,
  ): Promise<T> {
    const response = await app.call<T>(caller, method, url, payload);
    expect([200, 201, 202], `${method} ${url}: ${JSON.stringify(response.body)}`).toContain(
      response.status,
    );
    return response.body;
  }

  const newParcel = (extra: object = {}): object => ({
    idempotencyKey: randomUUID(),
    merchantId,
    senderName: "Boutique Farah",
    senderPhone: "+21671234567",
    origin: {
      rawInput: "Rue de Marseille",
      countryCode: "TN",
      coordinates: { lat: 36.8, lng: 10.18 },
    },
    recipientName: "Sonia Gharbi",
    recipientPhone: "+21624201314",
    destination: {
      rawInput: "12 rue de la Liberté",
      city: "Ariana",
      countryCode: "TN",
      coordinates: { lat: 36.8665, lng: 10.1647 },
    },
    currency: "TND",
    ...extra,
  });

  const create = (extra: object = {}): Promise<{ id: string; recipientId: string }> =>
    ok(dispatcher, "POST", "/v1/shipments", newParcel(extra));

  function messages(): Promise<{ template_key: string; recipient: string; locale: string }[]> {
    return withTenantContext(
      app.database.migrator,
      tenantId,
      (tx) => tx<{ template_key: string; recipient: string; locale: string }[]>`
        select template_key, recipient, locale from notification_log
         where tenant_id = ${tenantId} order by created_at, template_key`,
    );
  }

  describe("a recipient", () => {
    it("who is blocked gets no new parcel, and one is not redirected to them", async () => {
      const { recipientId } = await create();
      const other = await create({ recipientPhone: "+21624999999", recipientName: "Ali" });
      await ok(owner, "POST", `/v1/recipients/${recipientId}/block`, { reason: "Refuse toujours" });

      expect(await app.call(dispatcher, "POST", "/v1/shipments", newParcel())).toMatchObject({
        status: 422,
        body: { code: "RECIPIENT_BLOCKED" },
      });
      expect(
        await app.call(dispatcher, "POST", `/v1/shipments/${other.id}/amendments`, {
          recipientPhone: "+21624201314",
        }),
      ).toMatchObject({ status: 422, body: { code: "RECIPIENT_BLOCKED" } });

      await ok(owner, "POST", `/v1/recipients/${recipientId}/unblock`);
      await create();
    });

    it("is found by name or number, with their deliveries counted from the parcels", async () => {
      const { recipientId } = await create();
      const failedId = await create();
      await withTenantContext(
        app.database.migrator,
        tenantId,
        (tx) => tx`update shipments set status = 'DELIVERED', attempt_count = 3
                    where id = ${failedId.id}`,
      );
      await create({ recipientPhone: "+21624999999", recipientName: "Ali" });

      const find = (q: string): Promise<{ data: { id: string }[] }> =>
        ok(dispatcher, "GET", `/v1/recipients?q=${encodeURIComponent(q)}`);
      const expected = {
        id: recipientId,
        totalShipments: 2,
        successfulDeliveries: 1,
        failedDeliveries: 2,
      };
      expect((await find("gharbi")).data).toMatchObject([expected]);
      expect((await find("24 201 314")).data).toMatchObject([expected]);
      expect((await find("Rue%")).data).toEqual([]);
      expect(await ok(dispatcher, "GET", `/v1/recipients/${recipientId}`)).toMatchObject(expected);
    });
  });

  it("takes no new cash parcel from a courier that does not handle cash", async () => {
    await withTenantContext(
      app.database.migrator,
      tenantId,
      (tx) => tx`update tenant_features set enabled = false
                  where tenant_id = ${tenantId} and feature_key = 'COD_ENABLED'`,
    );
    expect(
      await app.call(dispatcher, "POST", "/v1/shipments", newParcel({ codAmountMinor: 45_000 })),
    ).toMatchObject({ status: 403, body: { code: "FEATURE_NOT_ENTITLED" } });
    await create();
  });

  describe("an address change", () => {
    const newAddress = { destinationRawInput: "Avenue Habib Bourguiba", destinationCity: "Sousse" };

    it("moves the parcel in the plan, and is refused while a route carries it", async () => {
      const { migrator } = app.database;
      const { id } = await create();
      await ok(dispatcher, "POST", `/v1/shipments/${id}/amendments`, newAddress);

      const addresses = await withTenantContext(
        migrator,
        tenantId,
        (tx) => tx<{ id: string; same: boolean; raw_input: string }[]>`
          select a.id, l.to_address_id = s.destination_address_id as same, a.raw_input
            from shipments s
            join shipment_legs l on l.shipment_id = s.id and l.leg_type = 'LAST_MILE'
            join addresses a on a.id = l.to_address_id
           where s.id = ${id}`,
      );
      expect(addresses).toMatchObject([{ same: true, raw_input: "Avenue Habib Bourguiba" }]);
      // Nobody has placed the new address on the map yet, and a plan needs it.
      await ok(dispatcher, "POST", `/v1/addresses/${addresses[0]?.id ?? ""}/corrections`, {
        idempotencyKey: randomUUID(),
        coordinates: { lat: 35.8256, lng: 10.6084 },
        occurredAt: new Date().toISOString(),
      });

      const vehicle = await ok<{ id: string }>(owner, "POST", "/v1/vehicles", {
        plateNumber: `TU-${randomUUID().slice(0, 8)}`,
        type: "VAN",
        capacityParcels: 40,
      });
      const route = await ok<{ id: string }>(dispatcher, "POST", "/v1/routes", {
        plannedDate: tunisToday(),
        driverId: driver.driverId,
        vehicleId: vehicle.id,
        startHubId: await seedHub(migrator, tenantId),
      });
      const waiting = await ok<{ data: { legId: string }[] }>(
        dispatcher,
        "GET",
        "/v1/dispatch/work-queue?stage=NOT_COLLECTED",
      );
      const plan = await ok<{ stops: { id: string }[] }>(
        dispatcher,
        "POST",
        `/v1/routes/${route.id}/stops`,
        { legIds: waiting.data.map((leg) => leg.legId) },
      );
      expect(plan.stops).toHaveLength(1);

      expect(
        await app.call(dispatcher, "POST", `/v1/shipments/${id}/amendments`, newAddress),
      ).toMatchObject({ status: 422, body: { code: "SHIPMENT_ON_ROUTE" } });

      await ok(dispatcher, "POST", `/v1/routes/${route.id}/cancel`, { reason: "Panne" });
      await ok(dispatcher, "POST", `/v1/shipments/${id}/amendments`, newAddress);
    });
  });

  describe("messages", () => {
    it("reach the recipient in their own language, else the courier's", async () => {
      await create({ recipientLanguage: "ar" });
      const { id } = await create();
      await ok(dispatcher, "POST", `/v1/shipments/${id}/cancel`, {
        idempotencyKey: randomUUID(),
        reason: "Erreur de saisie",
      });
      const door = await parcelAtTheDoor(app, { tenantId, merchantId, driverId: driver.driverId });
      expect(door).toBeTypeOf("string");
      await app.deliverEvents(tenantId);

      expect(await messages()).toEqual(
        expect.arrayContaining([
          { template_key: "shipment.cancelled", recipient: "+21624201314", locale: "ar" },
          {
            template_key: "shipment.out_for_delivery",
            recipient: expect.stringMatching(/^\+2162/u) as string,
            locale: "fr",
          },
        ]),
      );
    });
  });

  it("shows the recipient every step of the journey", async () => {
    const { id } = await create();
    const { trackingNumber } = await ok<{ trackingNumber: string }>(
      owner,
      "GET",
      `/v1/shipments/${id}`,
    );
    const shipments = app.nest.get(ShipmentService, { strict: false });
    const driverId = driver.driverId;
    await TenantContext.run({ tenantId: asTenantId(tenantId), actorType: "system" }, () =>
      shipments.recordEvent(
        id,
        { eventType: "assigned", idempotencyKey: randomUUID(), driverId },
        { actor: { actorType: "SYSTEM" } },
      ),
    );
    await ok(dispatcher, "POST", `/v1/shipments/${id}/pickup`, {
      idempotencyKey: randomUUID(),
      driverId,
    });
    const hubId = await seedHub(app.database.migrator, tenantId);
    await ok(owner, "POST", `/v1/hubs/${hubId}/inbound`, {
      idempotencyKey: randomUUID(),
      trackingNumber,
    });

    const view = await app.nest
      .get(TrackingService, { strict: false })
      .getPublicTracking(asTenantId(tenantId), trackingNumber);
    expect(view.timeline.map((step) => step.type)).toEqual([
      "CREATED",
      "PICKED_UP",
      "ARRIVED_AT_HUB",
    ]);
  });

  it("says it is ready only while its database answers", async () => {
    const server = app.nest.getHttpAdapter().getInstance();
    const ask = async (url: string): Promise<{ status: number; body: unknown }> => {
      const response = await server.inject({ method: "GET", url });
      return { status: response.statusCode, body: response.json() };
    };
    expect(await ask("/health")).toEqual({ status: 200, body: { status: "ok" } });
    expect(await ask("/ready")).toEqual({ status: 200, body: { status: "ok" } });

    const probe = vi
      .spyOn(app.nest.get(DatabaseService, { strict: false }), "isHealthy")
      .mockResolvedValue(false);
    expect(await ask("/ready")).toEqual({ status: 503, body: { status: "unavailable" } });
    expect((await ask("/health")).status).toBe(200);
    probe.mockRestore();
  });
});
