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
import { parcelAtTheDoor } from "./parcel.harness.js";

interface Problem {
  readonly code: string;
}

interface Manifest {
  readonly id: string;
  readonly code: string;
  readonly status: string;
  readonly itemCount: number;
  readonly fromHubName: string | null;
  readonly toHubName: string | null;
}

interface Parcel {
  readonly id: string;
  readonly trackingNumber: string;
  readonly status: string;
  readonly currentCustodyId: string | null;
}

/** Two hubs, a lorry between them, and the people at each end. Over HTTP. */
describe("moving parcels between hubs over HTTP", () => {
  let app: TestApp;
  const tenants: string[] = [];
  let tenantId: string;
  let tunis: string;
  let sfax: string;
  let owner: TestCaller;
  let inTunis: TestCaller;
  let inSfax: TestCaller;

  beforeAll(async () => {
    app = await startTestApp();
  }, 240_000);

  afterAll(async () => {
    await deleteTenants(app.database.migrator, tenants);
    await app.close();
  });

  beforeEach(async () => {
    const { migrator } = app.database;
    tenantId = await createTenant(migrator, "hubs");
    tenants.push(tenantId);
    await enableFeatures(migrator, tenantId, ["MULTI_HUB_ENABLED", "LINEHAUL_ENABLED"]);
    tunis = await seedHub(migrator, tenantId, "TUN");
    sfax = await seedHub(migrator, tenantId, "SFX");
    owner = { tenantId, roles: ["OWNER"], userId: randomUUID() };
    inTunis = { tenantId, roles: ["HUB_OPERATOR"], userId: randomUUID(), hubScope: [tunis] };
    inSfax = { tenantId, roles: ["HUB_OPERATOR"], userId: randomUUID(), hubScope: [sfax] };
  });

  async function ok<T>(
    caller: TestCaller,
    method: "GET" | "POST" | "DELETE",
    url: string,
    body?: object,
  ): Promise<T> {
    const response = await app.call<T>(caller, method, url, body);
    expect(response.status, JSON.stringify(response.body)).toBeLessThan(300);
    return response.body;
  }

  async function refusal(caller: TestCaller, url: string, body?: object): Promise<string> {
    const response = await app.call<Problem>(caller, body ? "POST" : "GET", url, body);
    expect(response.status).toBeGreaterThanOrEqual(400);
    return response.body.code;
  }

  const send = (extra: object = {}) => ({ idempotencyKey: randomUUID(), ...extra });
  const parcelOf = (id: string) => ok<Parcel>(owner, "GET", `/v1/shipments/${id}`);

  /** Collected by a driver, then scanned in at a hub. */
  async function parcelIn(hubId: string): Promise<Parcel> {
    const { migrator } = app.database;
    const merchantId = await seedMerchantRow(
      migrator,
      tenantId,
      `Shop ${randomUUID().slice(0, 8)}`,
    );
    const driver = await seedDriverLogin(migrator, tenantId);
    const id = await parcelAtTheDoor(app, { tenantId, merchantId, driverId: driver.driverId });
    const { trackingNumber } = await parcelOf(id);
    await ok(owner, "POST", `/v1/hubs/${hubId}/inbound`, send({ trackingNumber }));
    return parcelOf(id);
  }

  async function open(caller = inTunis): Promise<Manifest> {
    return ok<Manifest>(
      caller,
      "POST",
      "/v1/manifests",
      send({ type: "LINEHAUL", fromHubId: tunis, toHubId: sfax }),
    );
  }

  const add = (manifestId: string, trackingNumber: string, caller = inTunis) =>
    ok<object>(caller, "POST", `/v1/manifests/${manifestId}/items`, send({ trackingNumber }));

  it("loads by label, sends, receives and closes, with names throughout", async () => {
    const parcel = await parcelIn(tunis);
    const manifest = await open();
    expect(manifest.fromHubName).not.toBeNull();
    expect(manifest.toHubName).not.toBeNull();

    expect(await add(manifest.id, parcel.trackingNumber)).toMatchObject({
      shipmentId: parcel.id,
      recipientName: expect.any(String) as string,
      scanStatus: "EXPECTED",
    });
    await ok(inTunis, "POST", `/v1/manifests/${manifest.id}/seal`, send());
    await ok(inTunis, "POST", `/v1/manifests/${manifest.id}/dispatch`, send());
    expect((await parcelOf(parcel.id)).status).toBe("IN_TRANSIT");

    const { trackingNumber } = parcel;
    await ok(inSfax, "POST", `/v1/manifests/${manifest.id}/receive`, send({ trackingNumber }));
    expect(await parcelOf(parcel.id)).toMatchObject({ status: "AT_HUB", currentCustodyId: sfax });

    await ok(inSfax, "POST", `/v1/manifests/${manifest.id}/finalise-receipt`, send());
    const closed = await ok<Manifest>(
      inSfax,
      "POST",
      `/v1/manifests/${manifest.id}/reconcile`,
      send(),
    );
    expect(closed).toMatchObject({ status: "RECONCILED", itemCount: 1 });
  });

  it("books a parcel in even when nobody pressed dispatch", async () => {
    const { id, trackingNumber } = await parcelIn(tunis);
    const manifest = await open();
    await add(manifest.id, trackingNumber);
    await ok(inTunis, "POST", `/v1/manifests/${manifest.id}/seal`, send());

    await ok(inSfax, "POST", `/v1/manifests/${manifest.id}/receive`, send({ trackingNumber }));
    expect(await parcelOf(id)).toMatchObject({ status: "AT_HUB", currentCustodyId: sfax });
    const events = await ok<{ data: { eventType: string }[] }>(
      owner,
      "GET",
      `/v1/shipments/${id}/events`,
    );
    expect(events.data.map((event) => event.eventType).slice(-3)).toEqual([
      "loaded",
      "departed",
      "arrived_at_hub",
    ]);
  });

  it("refuses a parcel that is standing somewhere else, or already on another lorry", async () => {
    const elsewhere = await parcelIn(sfax);
    const here = await parcelIn(tunis);
    const [first, second] = [await open(), await open()];

    const items = (manifest: Manifest) => `/v1/manifests/${manifest.id}/items`;
    expect(
      await refusal(inTunis, items(first), send({ trackingNumber: elsewhere.trackingNumber })),
    ).toBe("SHIPMENT_NOT_ELIGIBLE_FOR_MANIFEST");

    await add(first.id, here.trackingNumber);
    expect(
      await refusal(inTunis, items(second), send({ trackingNumber: here.trackingNumber })),
    ).toBe("SHIPMENT_ALREADY_ON_MANIFEST");
    // Either way of naming a parcel, never both and never neither.
    expect(await refusal(inTunis, items(first), send())).toBe("VALIDATION_FAILED");

    await ok(inTunis, "DELETE", `${items(first)}/${here.id}`);
    await add(second.id, here.trackingNumber);
    await ok(inTunis, "POST", `/v1/manifests/${second.id}/seal`, send());
    const late = await app.call<Problem>(inTunis, "DELETE", `${items(second)}/${here.id}`);
    expect(late.body.code).toBe("MANIFEST_NOT_OPEN");
  });

  it("books in the box nobody expected once somebody explains it", async () => {
    const expected = await parcelIn(tunis);
    const stray = await parcelIn(tunis);
    const manifest = await open();
    await add(manifest.id, expected.trackingNumber);
    await ok(inTunis, "POST", `/v1/manifests/${manifest.id}/seal`, send());
    await ok(inTunis, "POST", `/v1/manifests/${manifest.id}/dispatch`, send());

    const { trackingNumber } = stray;
    const url = `/v1/manifests/${manifest.id}`;
    expect(await refusal(inSfax, `${url}/receive`, send({ trackingNumber }))).toBe(
      "BARCODE_NOT_ON_MANIFEST",
    );
    await ok(inSfax, "POST", `${url}/finalise-receipt`, send());
    expect((await parcelOf(stray.id)).currentCustodyId).toBe(tunis);

    const reason = "Loaded by mistake in Tunis";
    await ok(inSfax, "POST", `${url}/discrepancies/resolve`, send({ trackingNumber, reason }));
    expect(await parcelOf(stray.id)).toMatchObject({ status: "AT_HUB", currentCustodyId: sfax });
  });

  it("scans a parcel back in when the lorry turns around", async () => {
    const { id, trackingNumber } = await parcelIn(tunis);
    const manifest = await open();
    await add(manifest.id, trackingNumber);
    await ok(inTunis, "POST", `/v1/manifests/${manifest.id}/seal`, send());
    await ok(inTunis, "POST", `/v1/manifests/${manifest.id}/dispatch`, send());

    await ok(inTunis, "POST", `/v1/hubs/${tunis}/inbound`, send({ trackingNumber }));
    expect(await parcelOf(id)).toMatchObject({ status: "AT_HUB", currentCustodyId: tunis });
  });

  it("says why a parcel cannot be booked in", async () => {
    const { trackingNumber } = await parcelIn(sfax);
    const scan = (body: object) =>
      ok<object>(inTunis, "POST", `/v1/hubs/${tunis}/inbound`, send(body));
    expect(await scan({ trackingNumber })).toMatchObject({ code: "SHIPMENT_AT_ANOTHER_HUB" });
    expect(await scan({ trackingNumber: "SD-NOBODY" })).toMatchObject({
      status: "REJECTED",
      code: "SHIPMENT_NOT_FOUND",
    });
  });

  it("keeps each hub to its own end of the handover", async () => {
    const parcel = await parcelIn(tunis);
    const manifest = await open();
    await add(manifest.id, parcel.trackingNumber);
    const url = `/v1/manifests/${manifest.id}`;
    const { trackingNumber } = parcel;

    expect(await refusal(inSfax, `${url}/seal`, send())).toBe("FORBIDDEN");
    await ok(inTunis, "POST", `${url}/seal`, send());
    expect(await refusal(inTunis, `${url}/receive`, send({ trackingNumber }))).toBe("FORBIDDEN");

    const { migrator } = app.database;
    const gabes = await seedHub(migrator, tenantId, "GAB");
    const outsider = { ...inSfax, hubScope: [gabes] };
    expect(await refusal(outsider, url)).toBe("NOT_FOUND");
    expect(await refusal(outsider, `${url}/items`)).toBe("NOT_FOUND");
    expect(await refusal(outsider, `/v1/hubs/${tunis}/inbound`, send({ trackingNumber }))).toBe(
      "NOT_FOUND",
    );
    const lineOf = async (caller: TestCaller) =>
      (await ok<{ data: Manifest[] }>(caller, "GET", "/v1/manifests")).data.map((row) => row.id);
    expect(await lineOf(outsider)).toEqual([]);
    expect(await lineOf(inSfax)).toEqual([manifest.id]);
    expect(await refusal(inSfax, "/v1/manifests?statut=OPEN")).toBe("VALIDATION_FAILED");
  });
});
