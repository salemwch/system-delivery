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
} from "./database.harness.js";
import type { DriverLogin } from "./database.harness.js";
import { parcelAtTheDoor } from "./parcel.harness.js";

interface Row {
  readonly id: string;
  readonly trackingNumber: string;
  readonly status: string;
  readonly recipientPhone: string;
  readonly merchantName: string | null;
}

/** Finding a parcel and answering for it at the counter, over HTTP. */
describe("the parcel desk over HTTP", () => {
  let app: TestApp;
  const tenants: string[] = [];
  let tenantId: string;
  let merchantId: string;
  let driver: DriverLogin;
  let dispatcher: TestCaller;
  let merchant: TestCaller;
  let driverCaller: TestCaller;

  beforeAll(async () => {
    app = await startTestApp();
  }, 240_000);

  afterAll(async () => {
    await deleteTenants(app.database.migrator, tenants);
    await app.close();
  });

  beforeEach(async () => {
    const { migrator } = app.database;
    tenantId = await createTenant(migrator, "desk");
    tenants.push(tenantId);
    await enableFeatures(migrator, tenantId, ["COD_ENABLED"]);
    merchantId = await seedMerchantRow(migrator, tenantId, "Boutique Yasmine");
    driver = await seedDriverLogin(migrator, tenantId);
    dispatcher = { tenantId, roles: ["DISPATCHER"], userId: randomUUID() };
    merchant = { tenantId, roles: ["MERCHANT"], userId: randomUUID(), merchantId };
    driverCaller = { tenantId, roles: ["DRIVER"], userId: driver.userId };
  });

  const parcel = (
    extra: { externalReference?: string; merchantId?: string; codAmountMinor?: number } = {},
  ) => parcelAtTheDoor(app, { tenantId, merchantId, driverId: driver.driverId, ...extra });

  async function find(query: string, caller = dispatcher): Promise<Row[]> {
    const response = await app.call<{ data: Row[] }>(caller, "GET", `/v1/shipments?${query}`);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    return response.body.data;
  }
  const idsOf = async (query: string, caller = dispatcher) =>
    (await find(query, caller)).map((row) => row.id);

  it("finds a parcel by what someone on the phone can read out", async () => {
    const wanted = await parcel({ externalReference: "CMD_2041" });
    await parcel({ externalReference: "CMDX2042" });
    const [row] = await find("q=CMD_2041");
    expect(row).toMatchObject({ id: wanted, merchantName: "Boutique Yasmine" });

    const { trackingNumber = "", recipientPhone = "" } = row ?? {};
    expect(await idsOf(`q=${trackingNumber.slice(2).toLowerCase()}`)).toEqual([wanted]);
    // Read out in pairs, without the country code.
    const local = recipientPhone.slice(4).replace(/(\d{2})(?=\d)/gu, "$1 ");
    expect(await idsOf(`q=${encodeURIComponent(local)}`)).toEqual([wanted]);
    // `_` is a character here, not "any character".
    expect(await idsOf("q=CMD_")).toEqual([wanted]);
    expect(await idsOf("q=ahmed")).toHaveLength(2);
  });

  it("filters by several statuses and by merchant at once", async () => {
    const other = await seedMerchantRow(app.database.migrator, tenantId, "Autre Boutique");
    const [mine, theirs] = [await parcel(), await parcel({ merchantId: other })];
    expect(await idsOf("status=CREATED,OUT_FOR_DELIVERY")).toEqual([theirs, mine]);
    expect(await idsOf(`status=OUT_FOR_DELIVERY&merchantId=${merchantId}`)).toEqual([mine]);
    expect(await idsOf("status=DELIVERED,RETURNED")).toEqual([]);
  });

  it("refuses a filter it does not understand instead of ignoring it", async () => {
    for (const query of ["status=LOST", "status=", "q=a", "merchantId=1", "stauts=CREATED"]) {
      const response = await app.call(dispatcher, "GET", `/v1/shipments?${query}`);
      expect(response.status, query).toBe(400);
    }
  });

  it("keeps a merchant's search inside their own parcels", async () => {
    const other = await seedMerchantRow(app.database.migrator, tenantId, "Autre Boutique");
    const [mine, theirs] = [await parcel(), await parcel({ merchantId: other })];
    expect(await idsOf("q=ahmed", merchant)).toEqual([mine]);
    expect(await idsOf(`merchantId=${other}`, merchant)).toEqual([]);
    for (const what of ["", "/events", "/proof"]) {
      const response = await app.call(merchant, "GET", `/v1/shipments/${theirs}${what}`);
      expect(response.status, what).toBe(404);
    }
  });

  it("keeps what parcels collect from whoever may not read it, on every route", async () => {
    const id = await parcel({ codAmountMinor: 45_000 });
    const trackingNumber = (await find("status=OUT_FOR_DELIVERY"))[0]?.trackingNumber ?? "";
    const finance: TestCaller = { tenantId, roles: ["FINANCE"], userId: randomUUID() };
    const paths = [
      "/v1/shipments",
      `/v1/shipments/${id}`,
      `/v1/shipments/lookup/${trackingNumber}`,
      "/v1/shipments/dashboard",
      `/v1/shipments/merchant/${merchantId}/stats`,
    ];
    // `deliveredCodMinor` is 0 until the parcel is handed over, hence "some".
    const amounts = async (caller: TestCaller, path: string) =>
      JSON.stringify((await app.call(caller, "GET", path)).body).match(
        /"(?:cod\w+|\w+Cod)Minor":[^,}]+/gu,
      ) ?? [];

    for (const path of paths) {
      const hidden = await amounts(dispatcher, path);
      expect(hidden.length, path).toBeGreaterThan(0);
      expect(
        hidden.every((amount) => amount.endsWith(":null")),
        path,
      ).toBe(true);
      expect(
        (await amounts(finance, path)).some((amount) => /:"[1-9]/u.test(amount)),
        path,
      ).toBe(true);
    }
  });

  it("names the driver to staff, and only the step to a merchant", async () => {
    const id = await parcel();
    const failed = await app.call(driverCaller, "POST", `/v1/shipments/${id}/fail`, {
      idempotencyKey: randomUUID(),
      reasonCode: "CUSTOMER_REFUSED",
    });
    expect(failed.status, JSON.stringify(failed.body)).toBe(200);

    const last = async (caller: TestCaller) => {
      const { body } = await app.call<{ data: Record<string, unknown>[] }>(
        caller,
        "GET",
        `/v1/shipments/${id}/events`,
      );
      return body.data.find((event) => event["reasonCode"] === "CUSTOMER_REFUSED");
    };
    expect(await last(dispatcher)).toMatchObject({
      driverId: driver.driverId,
      driverName: expect.any(String) as string,
      reasonLabels: { fr: expect.any(String) as string },
    });
    expect(await last(merchant)).toMatchObject({ driverName: null });
  });

  it("shows who took the parcel once it is delivered, and nothing before", async () => {
    const id = await parcel();
    const proof = () => app.call(dispatcher, "GET", `/v1/shipments/${id}/proof`);
    expect(await proof()).toMatchObject({ status: 200, body: { data: null } });

    const delivered = await app.call(driverCaller, "POST", `/v1/shipments/${id}/deliver`, {
      idempotencyKey: randomUUID(),
      pod: { podType: "id_check", recipientName: "Leila", recipientRelationship: "voisine" },
    });
    expect(delivered.status, JSON.stringify(delivered.body)).toBe(200);
    expect(await proof()).toMatchObject({
      status: 200,
      body: {
        data: {
          podType: "id_check",
          recipientName: "Leila",
          recipientRelationship: "voisine",
          capturedAt: expect.any(String) as string,
          media: [],
        },
      },
    });
    const { status, body } = await app.call(merchant, "GET", `/v1/shipments/${id}/proof`);
    expect(status).toBe(200);
    expect(body).toMatchObject({ data: { recipientName: "Leila" } });
  });
});
