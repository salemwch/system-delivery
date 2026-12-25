import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { startTestApp } from "./app.harness.js";
import type { TestApp, TestCaller } from "./app.harness.js";
import {
  createTenant,
  deleteTenants,
  enableFeatures,
  seedDriverLogin,
  seedHub,
  seedMerchantRow,
} from "./database.harness.js";
import type { DriverLogin } from "./database.harness.js";
import { parcelAtTheDoor } from "./parcel.harness.js";

/** Nobody leaves, and nothing closes, with a parcel or money still in hand (docs/02 §3.3, §3.4). */
describe("letting a driver go and closing a hub over HTTP", () => {
  let app: TestApp;
  const tenants: string[] = [];
  let tenantId: string;
  let merchantId: string;
  let hub: string;
  let driver: DriverLogin;
  let owner: TestCaller;

  beforeAll(async () => {
    app = await startTestApp();
  }, 240_000);

  afterAll(async () => {
    await deleteTenants(app.database.migrator, tenants);
    await app.close();
  });

  beforeEach(async () => {
    const { migrator } = app.database;
    tenantId = await createTenant(migrator, "closing");
    tenants.push(tenantId);
    await enableFeatures(migrator, tenantId, ["MULTI_HUB_ENABLED", "COD_ENABLED"]);
    merchantId = await seedMerchantRow(migrator, tenantId, "Boutique");
    hub = await seedHub(migrator, tenantId);
    driver = await seedDriverLogin(migrator, tenantId);
    owner = { tenantId, roles: ["OWNER"], userId: randomUUID() };
  });

  /** What the API answered: the error code, else the new status. */
  async function post(url: string, body: object = {}, caller = owner): Promise<string> {
    const response = await app.call<{ code?: string; status?: string }>(caller, "POST", url, body);
    const said = response.status >= 400 ? response.body.code : response.body.status;
    return said ?? String(response.status);
  }

  const letGo = () => post(`/v1/drivers/${driver.driverId}/deactivate`);
  const parcel = (codAmountMinor = 0) =>
    parcelAtTheDoor(app, { tenantId, merchantId, driverId: driver.driverId, codAmountMinor });

  it("keeps a driver who still holds a parcel, then the hub that took it back", async () => {
    const id = await parcel();
    expect(await letGo()).toBe("DRIVER_HOLDS_PARCELS");

    const { body } = await app.call<{ trackingNumber: string }>(
      owner,
      "GET",
      `/v1/shipments/${id}`,
    );
    await post(`/v1/hubs/${hub}/inbound`, {
      idempotencyKey: randomUUID(),
      trackingNumber: body.trackingNumber,
    });
    expect(await letGo()).toBe("INACTIVE");
    expect(await post(`/v1/hubs/${hub}/deactivate`)).toBe("HUB_HOLDS_PARCELS");
  });

  it("keeps a driver who still owes cash", async () => {
    const id = await parcel(45_000);
    const delivered = await app.call(
      { tenantId, roles: ["DRIVER"], userId: driver.userId },
      "POST",
      `/v1/shipments/${id}/deliver`,
      {
        idempotencyKey: randomUUID(),
        codCollected: true,
        pod: { podType: "id_check", recipientName: "Ahmed" },
      },
    );
    expect(delivered.status, JSON.stringify(delivered.body)).toBe(200);
    await app.deliverEvents(tenantId);
    expect(await letGo()).toBe("DRIVER_HOLDS_CASH");
  });

  it("keeps a hub with a manifest under way, and closes an empty one", async () => {
    const elsewhere = await seedHub(app.database.migrator, tenantId);
    const opened = await app.call(owner, "POST", "/v1/manifests", {
      type: "TRANSFER",
      fromHubId: hub,
      toHubId: elsewhere,
      idempotencyKey: randomUUID(),
    });
    expect(opened.status, JSON.stringify(opened.body)).toBe(201);
    expect(await post(`/v1/hubs/${hub}/deactivate`)).toBe("HUB_HAS_OPEN_MANIFESTS");
    expect(await post(`/v1/hubs/${elsewhere}/deactivate`)).toBe("HUB_HAS_OPEN_MANIFESTS");

    const empty = await seedHub(app.database.migrator, tenantId);
    expect(await post(`/v1/hubs/${empty}/deactivate`)).toBe("INACTIVE");
  });
});
