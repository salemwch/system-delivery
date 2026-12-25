import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { TokenService, permissionsForRoles } from "../src/modules/identity/index.js";
import { ShipmentService } from "../src/modules/shipment/index.js";
import { RealtimeGateway } from "../src/modules/tracking/index.js";
import { TenantContext, asTenantId } from "../src/shared/database/tenant-context.js";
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

const ARIANA = { lat: 36.8665, lng: 10.1647 };
const LA_MARSA = { lat: 36.8782, lng: 10.3247 };

/**
 * A dispatcher's day over HTTP, in the real application: what is waiting, who
 * takes it, what happens on the road, and what comes back (docs/02 §3.7–3.10,
 * docs/08 §4.2).
 */
describe("a dispatcher's day over HTTP", () => {
  let app: TestApp;
  const tenants: string[] = [];

  let tenantId: string;
  let merchantId: string;
  let hubId: string;
  let vehicleId: string;
  let driver: DriverLogin;
  let owner: TestCaller;
  let dispatcher: TestCaller;
  let hubOperator: TestCaller;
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
    tenantId = await createTenant(migrator, "day");
    tenants.push(tenantId);
    await enableFeatures(migrator, tenantId, [
      "COD_ENABLED",
      "MULTI_HUB_ENABLED",
      "ROUTE_OPTIMIZATION_ENABLED",
    ]);
    merchantId = await seedMerchantRow(migrator, tenantId, "Boutique Farah");
    hubId = await seedHub(migrator, tenantId);
    driver = await seedDriverLogin(migrator, tenantId);
    owner = { tenantId, roles: ["OWNER"], userId: randomUUID() };
    dispatcher = {
      tenantId,
      roles: ["DISPATCHER"],
      userId: await seedStaffUser(migrator, tenantId),
    };
    hubOperator = { tenantId, roles: ["HUB_OPERATOR"], userId: randomUUID() };
    driverCaller = { tenantId, roles: ["DRIVER"], userId: driver.userId };
    vehicleId = (
      await ok<{ id: string }>(owner, "POST", "/v1/vehicles", {
        plateNumber: `TU-${randomUUID().slice(0, 8)}`,
        type: "VAN",
        capacityParcels: 40,
      })
    ).id;
  });

  // ── What people do ────────────────────────────────────────────────────────

  async function ok<T = Record<string, unknown>>(
    caller: TestCaller,
    method: "GET" | "POST" | "PATCH",
    url: string,
    payload?: object,
  ): Promise<T> {
    const response = await app.call<T>(caller, method, url, payload);
    expect([200, 201, 202], `${method} ${url}: ${JSON.stringify(response.body)}`).toContain(
      response.status,
    );
    return response.body;
  }

  async function refused(
    caller: TestCaller,
    method: "GET" | "POST" | "PATCH",
    url: string,
    payload?: object,
  ): Promise<string> {
    const response = await app.call<{ code: string }>(caller, method, url, payload);
    expect(response.status, JSON.stringify(response.body)).toBeGreaterThanOrEqual(400);
    return response.body.code;
  }

  interface ParcelOptions {
    readonly to?: { lat: number; lng: number };
    readonly phone?: string;
    readonly codAmountMinor?: number;
  }

  async function parcel(options: ParcelOptions = {}): Promise<string> {
    const phone =
      options.phone ?? `+2162${String(Math.floor(Math.random() * 10_000_000)).padStart(7, "0")}`;
    const shipment = await ok<{ id: string }>(dispatcher, "POST", "/v1/shipments", {
      idempotencyKey: randomUUID(),
      merchantId,
      senderName: "Boutique Farah",
      senderPhone: "+21671234567",
      origin: {
        rawInput: "Rue de Marseille",
        city: "Tunis",
        countryCode: "TN",
        coordinates: { lat: 36.8, lng: 10.18 },
      },
      recipientName: "Sonia Gharbi",
      recipientPhone: phone,
      destination: {
        rawInput: "12 rue de la Liberté",
        city: "Ariana",
        countryCode: "TN",
        coordinates: options.to ?? ARIANA,
      },
      currency: "TND",
      codAmountMinor: options.codAmountMinor ?? 45_000,
    });
    return shipment.id;
  }

  /** Collected from the merchant by some driver and booked in at a hub. */
  async function atHub(options: ParcelOptions = {}, hub = hubId): Promise<string> {
    const id = await parcel(options);
    await collect(id, driver.driverId);
    await inbound(id, hub);
    return id;
  }

  async function collect(id: string, driverId: string): Promise<void> {
    if ((await shipment(id)).status === "CREATED") {
      const shipments = app.nest.get(ShipmentService, { strict: false });
      await TenantContext.run({ tenantId: asTenantId(tenantId), actorType: "system" }, () =>
        shipments.recordEvent(
          id,
          { eventType: "assigned", idempotencyKey: randomUUID(), driverId },
          { actor: { actorType: "SYSTEM" } },
        ),
      );
    }
    await ok(dispatcher, "POST", `/v1/shipments/${id}/pickup`, {
      idempotencyKey: randomUUID(),
      driverId,
    });
  }

  async function inbound(id: string, hub = hubId): Promise<void> {
    const { trackingNumber } = await shipment(id);
    const scan = await ok<{ status: string; reason: string | null }>(
      hubOperator,
      "POST",
      `/v1/hubs/${hub}/inbound`,
      { idempotencyKey: randomUUID(), trackingNumber },
    );
    expect(scan.status, scan.reason ?? "").toBe("ACCEPTED");
  }

  interface Shipment {
    readonly trackingNumber: string;
    readonly status: string;
    readonly currentCustodyType: string | null;
    readonly currentCustodyId: string | null;
  }

  function shipment(id: string): Promise<Shipment> {
    return ok<Shipment>(owner, "GET", `/v1/shipments/${id}`);
  }

  interface QueueItem {
    readonly legId: string;
    readonly shipmentId: string;
    readonly legType: string;
    readonly contactName: string;
    readonly contactPhone: string;
    readonly merchantName: string;
    readonly located: boolean;
    readonly heldAt: { readonly type: string; readonly id: string } | null;
    readonly attemptCount: number;
  }

  async function queue(query = ""): Promise<readonly QueueItem[]> {
    return (await ok<{ data: QueueItem[] }>(dispatcher, "GET", `/v1/dispatch/work-queue${query}`))
      .data;
  }

  async function legOf(id: string, query = ""): Promise<string> {
    const item = (await queue(query)).find((waiting) => waiting.shipmentId === id);
    if (item === undefined) {
      throw new Error(`parcel ${id} is not waiting to be planned`);
    }
    return item.legId;
  }

  interface Plan {
    readonly stops: readonly {
      readonly id: string;
      readonly legIds: string[];
      readonly status: string;
      readonly serviceDurationS: number;
    }[];
  }

  async function draft(shipmentIds: readonly string[], extra: object = {}): Promise<string> {
    const legIds: string[] = [];
    for (const id of shipmentIds) {
      legIds.push(await legOf(id, "").catch(() => legOf(id, "?stage=NOT_COLLECTED")));
    }
    const route = await ok<{ id: string }>(dispatcher, "POST", "/v1/routes", {
      plannedDate: tunisToday(),
      driverId: driver.driverId,
      vehicleId,
      startHubId: hubId,
      ...extra,
    });
    await ok<Plan>(dispatcher, "POST", `/v1/routes/${route.id}/stops`, { legIds });
    return route.id;
  }

  async function publish(shipmentIds: readonly string[], extra: object = {}): Promise<string> {
    const routeId = await draft(shipmentIds, extra);
    await ok(dispatcher, "POST", `/v1/routes/${routeId}/publish`);
    return routeId;
  }

  async function driverStarts(routeId: string): Promise<void> {
    await ok(driverCaller, "POST", `/v1/drivers/me/routes/${routeId}/start`);
    await app.deliverEvents(tenantId);
  }

  async function deliver(id: string, extra: object = {}): Promise<void> {
    await ok(driverCaller, "POST", `/v1/shipments/${id}/deliver`, {
      idempotencyKey: randomUUID(),
      codCollected: true,
      pod: { podType: "id_check", recipientName: "Sonia" },
      ...extra,
    });
    await app.deliverEvents(tenantId);
  }

  async function fail(id: string, reasonCode = "NO_ANSWER"): Promise<void> {
    await ok(driverCaller, "POST", `/v1/shipments/${id}/fail`, {
      idempotencyKey: randomUUID(),
      reasonCode,
    });
    await app.deliverEvents(tenantId);
  }

  interface Manifest {
    readonly summary: { readonly codExpected?: readonly { readonly amountMinor: string }[] };
    readonly stops: readonly {
      readonly id: string;
      readonly status: string;
      readonly failureReason: string | null;
      readonly shipments: readonly {
        readonly shipmentId: string;
        readonly recipientName: string;
        readonly cod?: { readonly amountMinor: string };
      }[];
    }[];
  }

  const manifest = (caller: TestCaller, routeId: string) =>
    ok<Manifest>(caller, "GET", `/v1/routes/${routeId}/manifest`);

  interface Exception {
    readonly id: string;
    readonly kind: string;
    readonly shipmentId: string | null;
    readonly driverId: string | null;
    readonly detail: Record<string, unknown>;
    readonly resolution: string | null;
  }

  async function exceptions(query = ""): Promise<readonly Exception[]> {
    return (await ok<{ data: Exception[] }>(owner, "GET", `/v1/dispatch/exceptions${query}`)).data;
  }

  // ── The day ───────────────────────────────────────────────────────────────

  it("plans what is at the hub, sends it out, and finishes when every parcel has an outcome", async () => {
    const [first, second] = [await atHub(), await atHub({ to: LA_MARSA })];
    const waiting = await queue();
    expect(waiting.map((item) => item.shipmentId).sort()).toEqual([first, second].sort());
    expect(waiting[0]).toMatchObject({
      merchantName: "Boutique Farah",
      located: true,
      heldAt: { type: "HUB", id: hubId },
    });

    const routeId = await publish([first, second]);
    // Planned, so nobody can plan it twice.
    expect(await queue()).toEqual([]);

    // ⚠️ The driver had no name on a parcel that came through a hub, and their own
    // access hid it: they saw an empty route.
    const seen = await manifest(driverCaller, routeId);
    expect(seen.stops).toHaveLength(2);
    expect(seen.stops[0]?.shipments[0]?.cod?.amountMinor).toBe("45000");

    await driverStarts(routeId);
    expect(await shipment(first)).toMatchObject({
      status: "OUT_FOR_DELIVERY",
      currentCustodyType: "DRIVER",
      currentCustodyId: driver.driverId,
    });

    await deliver(first);
    expect(await refused(driverCaller, "POST", `/v1/drivers/me/routes/${routeId}/complete`)).toBe(
      "ROUTE_HAS_OPEN_STOPS",
    );
    await fail(second);

    const route = await ok<{ progress: object; driverName: string; delayMinutes: number | null }>(
      dispatcher,
      "GET",
      `/v1/routes/${routeId}`,
    );
    expect(route.progress).toEqual({ total: 2, completed: 1, failed: 1, skipped: 0, parcels: 2 });
    await ok(driverCaller, "POST", `/v1/drivers/me/routes/${routeId}/complete`);
  });

  it("puts a failed delivery back in the queue, and on another route the same day", async () => {
    const id = await atHub();
    const morning = await publish([id]);
    await driverStarts(morning);
    await fail(id);
    await ok(driverCaller, "POST", `/v1/drivers/me/routes/${morning}/complete`);

    const again = (await queue()).find((item) => item.shipmentId === id);
    expect(again).toMatchObject({ attemptCount: 1, heldAt: { type: "DRIVER" } });

    const evening = await publish([id]);
    await driverStarts(evening);
    expect((await shipment(id)).status).toBe("OUT_FOR_DELIVERY");
    await deliver(id);
    // Each attempt kept its own leg: the first says it failed, the second why it ended.
    const legs = await withTenantContext(
      app.database.migrator,
      tenantId,
      (tx) =>
        tx<
          { status: string }[]
        >`select status from shipment_legs where shipment_id = ${id} order by leg_number`,
    );
    expect(legs.map((leg) => leg.status)).toEqual(["FAILED", "COMPLETED"]);
    await ok(driverCaller, "POST", `/v1/drivers/me/routes/${evening}/complete`);
  });

  it("does not send out a parcel that is at another hub", async () => {
    const otherHub = await seedHub(app.database.migrator, tenantId);
    const [here, elsewhere] = [await atHub(), await atHub({ to: LA_MARSA }, otherHub)];
    const routeId = await publish([here, elsewhere]);
    await driverStarts(routeId);

    // Still where it was, and its recipient was not told that it is coming.
    expect(await shipment(elsewhere)).toMatchObject({
      status: "AT_HUB",
      currentCustodyType: "HUB",
      currentCustodyId: otherHub,
    });
    expect(await exceptions()).toEqual([
      expect.objectContaining({
        kind: "PARCEL_LEFT_BEHIND",
        shipmentId: elsewhere,
        driverId: driver.driverId,
        detail: { reason: "AT_ANOTHER_HUB" },
      }),
    ]);
    expect((await queue()).map((item) => item.shipmentId)).toEqual([elsewhere]);

    await deliver(here);
    await ok(driverCaller, "POST", `/v1/drivers/me/routes/${routeId}/complete`);
  });

  it("sends a parcel out when the driver collects it on the way", async () => {
    const [aboard, atMerchant] = [await atHub(), await parcel({ to: LA_MARSA })];
    const routeId = await publish([aboard, atMerchant]);
    await driverStarts(routeId);
    expect((await shipment(atMerchant)).status).toBe("ASSIGNED");

    await collect(atMerchant, driver.driverId);
    await app.deliverEvents(tenantId);
    expect((await shipment(atMerchant)).status).toBe("OUT_FOR_DELIVERY");
    expect(await exceptions()).toEqual([]);
  });

  it("finishes sending parcels out when a start is repeated, and changes nothing else", async () => {
    const id = await atHub();
    const routeId = await publish([id]);
    await driverStarts(routeId);
    await driverStarts(routeId);
    const events = await withTenantContext(
      app.database.migrator,
      tenantId,
      (tx) =>
        tx`select 1 from shipment_events where shipment_id = ${id} and event_type = 'out_for_delivery'`,
    );
    expect(events).toHaveLength(1);
  });

  it("takes a parcel brought back to the hub off the route", async () => {
    const id = await atHub();
    const routeId = await publish([id]);
    await driverStarts(routeId);
    await inbound(id);
    await app.deliverEvents(tenantId);

    expect((await manifest(owner, routeId)).stops[0]).toMatchObject({
      status: "SKIPPED",
      failureReason: "PARCEL_NOT_ON_BOARD",
    });
    expect((await queue()).map((item) => item.shipmentId)).toEqual([id]);
    expect(await exceptions()).toEqual([
      expect.objectContaining({ kind: "PARCEL_LEFT_BEHIND", detail: { reason: "BACK_AT_HUB" } }),
    ]);
  });

  it("makes one stop of parcels for one person at one place", async () => {
    const phone = "+21620777888";
    const routeId = await draft([await atHub({ phone }), await atHub({ phone }), await atHub()]);
    const plan = await ok<Plan>(dispatcher, "POST", `/v1/routes/${routeId}/stops/remove`, {
      stopIds: [randomUUID()],
    });
    // Same street, different person: a stop of their own.
    expect(plan.stops.map((stop) => stop.legIds.length).sort()).toEqual([1, 2]);
    expect(plan.stops[0]?.serviceDurationS).toBe(300);

    // Added later, it still joins the stop it belongs to.
    const late = await atHub({ phone });
    const after = await ok<Plan>(dispatcher, "POST", `/v1/routes/${routeId}/stops`, {
      legIds: [await legOf(late)],
    });
    expect(after.stops.map((stop) => stop.legIds.length).sort()).toEqual([1, 3]);
  });

  it("returns a skipped stop and a cancelled route to the queue, with the reason kept", async () => {
    const [first, second] = [await atHub(), await atHub({ to: LA_MARSA })];
    const routeId = await publish([first, second]);
    const stop = (await manifest(owner, routeId)).stops[0];
    expect(
      await refused(dispatcher, "POST", `/v1/routes/${routeId}/stops/${String(stop?.id)}/skip`, {
        reason: " ",
      }),
    ).toBe("VALIDATION_FAILED");
    await ok(dispatcher, "POST", `/v1/routes/${routeId}/stops/${String(stop?.id)}/skip`, {
      reason: "Route barrée",
    });
    expect((await exceptions())[0]).toMatchObject({
      kind: "STOP_SKIPPED",
      skipReason: "Route barrée",
    });
    expect(await queue()).toHaveLength(1);

    const cancelled = await ok<{ status: string; cancelReason: string }>(
      dispatcher,
      "POST",
      `/v1/routes/${routeId}/cancel`,
      { reason: "Camion en panne" },
    );
    expect(cancelled).toMatchObject({ status: "CANCELLED", cancelReason: "Camion en panne" });
    expect((await queue()).map((item) => item.shipmentId).sort()).toEqual([first, second].sort());
  });

  it("closes the stop of a cancelled parcel, on the road and in a draft", async () => {
    const [onRoad, inDraft, kept] = [
      await parcel(),
      await parcel({ to: LA_MARSA }),
      await parcel(),
    ];
    const live = await publish([onRoad]);
    const planned = await draft([inDraft, kept]);
    for (const id of [onRoad, inDraft]) {
      await ok(dispatcher, "POST", `/v1/shipments/${id}/cancel`, {
        idempotencyKey: randomUUID(),
        reason: "Commande annulée",
      });
    }
    await app.deliverEvents(tenantId);
    expect((await manifest(owner, live)).stops[0]).toMatchObject({
      status: "SKIPPED",
      failureReason: "PARCEL_CANCELLED",
    });
    const left = (await manifest(owner, planned)).stops;
    expect(left.flatMap((s) => s.shipments.map((p) => p.shipmentId))).toEqual([kept]);
  });

  it("drives a refused parcel back to its merchant, with nothing to collect", async () => {
    const id = await atHub();
    const out = await publish([id]);
    await driverStarts(out);
    await fail(id, "CUSTOMER_REFUSED");
    await ok(driverCaller, "POST", `/v1/drivers/me/routes/${out}/complete`);
    await inbound(id);
    expect((await shipment(id)).status).toBe("RETURN_PENDING");

    const waiting = (await queue()).find((item) => item.shipmentId === id);
    expect(waiting).toMatchObject({
      legType: "RETURN",
      contactName: "Boutique Farah",
      contactPhone: "+21671234567",
    });
    const back = await publish([id]);
    await driverStarts(back);
    expect(await shipment(id)).toMatchObject({
      status: "RETURN_PENDING",
      currentCustodyType: "DRIVER",
    });
    expect((await manifest(driverCaller, back)).stops[0]?.shipments[0]).toMatchObject({
      recipientName: "Boutique Farah",
      cod: { amountMinor: "0" },
    });

    await ok(driverCaller, "POST", `/v1/shipments/${id}/return/complete`, {
      idempotencyKey: randomUUID(),
      receivedByName: "Farah",
    });
    await app.deliverEvents(tenantId);
    expect((await manifest(owner, back)).stops[0]?.status).toBe("COMPLETED");
  });

  it("tells the dispatcher about a delivery the server refused", async () => {
    const id = await atHub();
    const routeId = await publish([id]);
    await driverStarts(routeId);
    await ok(owner, "POST", `/v1/shipments/${id}/cancel`, {
      idempotencyKey: randomUUID(),
      reason: "Annulé pendant la tournée",
    });

    const item = {
      idempotencyKey: randomUUID(),
      type: "DELIVERED",
      shipmentId: id,
      payload: {
        occurredAt: new Date().toISOString(),
        codCollected: true,
        pod: { podType: "id_check", recipientName: "Sonia" },
      },
    };
    const sync = { deviceId: "phone-1", pendingEvents: [item] };
    await ok(driverCaller, "POST", "/v1/drivers/me/sync", sync);
    await ok(driverCaller, "POST", "/v1/drivers/me/sync", sync); // the phone sends it again

    const refusedItems = (await exceptions()).filter((e) => e.kind === "OFFLINE_ITEM_REFUSED");
    expect(refusedItems).toEqual([
      expect.objectContaining({
        shipmentId: id,
        driverId: driver.driverId,
        detail: { type: "DELIVERED", code: "SHIPMENT_INVALID_TRANSITION", cashTaken: true },
      }),
    ]);
    const [first] = refusedItems;
    await ok(dispatcher, "POST", `/v1/dispatch/exceptions/${String(first?.id)}/resolve`, {
      resolution: "Colis rendu, argent remboursé",
    });
    expect((await exceptions()).map((e) => e.kind)).not.toContain("OFFLINE_ITEM_REFUSED");
    expect((await exceptions("?status=RESOLVED"))[0]?.resolution).toBe(
      "Colis rendu, argent remboursé",
    );
  });

  it("flags proof captured far from a trusted address", async () => {
    const [near, far] = [await atHub(), await atHub({ to: LA_MARSA })];
    const routeId = await publish([near, far]);
    await driverStarts(routeId);
    await deliver(near, { location: ARIANA });
    await deliver(far, { location: ARIANA });
    expect(await exceptions()).toEqual([
      expect.objectContaining({ kind: "POD_FAR_FROM_ADDRESS", shipmentId: far }),
    ]);
  });

  it("marks the driver's own stop reached when their phone gets there", async () => {
    const [here, further] = [await atHub(), await atHub({ to: LA_MARSA })];
    const routeId = await publish([here, further]);
    await driverStarts(routeId);
    const shift = await ok<{ id: string }>(driverCaller, "POST", "/v1/shifts", {
      driverId: driver.driverId,
      vehicleId,
    });
    const reached = new Date();
    const track = (position: { lat: number; lng: number }, at: Date) =>
      ok(driverCaller, "POST", "/v1/telemetry", {
        shiftId: shift.id,
        batchId: randomUUID(),
        positions: [{ t: at.toISOString(), lat: position.lat, lon: position.lng }],
      });

    // On the way is nowhere; standing there twice is one arrival.
    await track({ lat: 36.83, lng: 10.19 }, reached);
    await track(ARIANA, reached);
    await track(ARIANA, new Date());
    const arrivals = await withTenantContext(
      app.database.migrator,
      tenantId,
      (tx) => tx`select aggregate_id from outbox where event_type = 'shipment.arrived_at_stop'`,
    );
    expect(arrivals).toEqual([{ aggregate_id: here }]);
    await app.deliverEvents(tenantId);

    const stops = await ok<{
      stops: { status: string; actualArrivalAt: string | null; shipments: object[] }[];
    }>(owner, "GET", `/v1/routes/${routeId}/manifest`);
    expect(
      stops.stops
        .filter((stop) => stop.status === "ARRIVED")
        .map((stop) => [stop.actualArrivalAt, stop.shipments]),
    ).toEqual([[reached.toISOString(), [expect.objectContaining({ shipmentId: here })]]]);
  });

  it("lets a dispatcher put the pin where the geocoder only guessed", async () => {
    const id = await atHub();
    const { destination } = await ok<{ destination: { id: string } }>(
      dispatcher,
      "GET",
      `/v1/shipments/${id}`,
    );
    await withTenantContext(
      app.database.migrator,
      tenantId,
      (tx) => tx`update addresses set geocode_confidence = 0.4 where id = ${destination.id}`,
    );
    expect((await queue("?needsReview=true")).map((item) => item.shipmentId)).toEqual([id]);

    const place = (to: { lat: number; lng: number }) =>
      ok<{ status: string }>(dispatcher, "POST", `/v1/addresses/${destination.id}/corrections`, {
        idempotencyKey: randomUUID(),
        coordinates: to,
        occurredAt: new Date().toISOString(),
      });
    // Kilometres away, and applied: there was nothing reliable to protect.
    expect((await place(LA_MARSA)).status).toBe("APPLIED");
    expect(await queue("?needsReview=true")).toEqual([]);
    const source = await withTenantContext(
      app.database.migrator,
      tenantId,
      (tx) => tx`select geocode_source from addresses where id = ${destination.id}`,
    );
    expect(source).toEqual([{ geocode_source: "manual" }]);
    // Now that it is trusted, moving it that far again takes a second person.
    expect((await place(ARIANA)).status).toBe("PENDING_REVIEW");
  });

  it("shows which route, stop and driver a parcel is on, but not to its merchant", async () => {
    const id = await atHub();
    const routeId = await publish([id]);
    const legs = await ok<{ data: object[] }>(dispatcher, "GET", `/v1/shipments/${id}/legs`);
    expect(legs.data).toEqual([
      expect.objectContaining({
        legType: "LAST_MILE",
        routeId,
        routeStatus: "PUBLISHED",
        stopSequence: 0,
        driverId: driver.driverId,
        driverName: "Test Driver",
      }),
    ]);
    const merchant: TestCaller = {
      tenantId,
      roles: ["MERCHANT"],
      userId: randomUUID(),
      merchantId,
    };
    expect(await refused(merchant, "GET", `/v1/shipments/${id}/legs`)).toBe("FORBIDDEN");
  });

  it("gives no cash parcels to a driver whose cash is disputed", async () => {
    const cash = await draft([await atHub()]);
    const free = await draft([await atHub({ codAmountMinor: 0 })]);
    await withTenantContext(
      app.database.migrator,
      tenantId,
      (tx) => tx`
        insert into cod_remittances (tenant_id, code, driver_id, hub_id, currency,
          expected_amount_minor, declared_amount_minor, status, idempotency_key)
        values (${tenantId}, 'RM-TEST', ${driver.driverId}, ${hubId}, 'TND', 1000, 1000,
          'DISPUTED', ${randomUUID()})`,
    );
    expect(await refused(dispatcher, "POST", `/v1/routes/${cash}/publish`)).toBe(
      "DRIVER_COD_FROZEN",
    );
    await ok(dispatcher, "POST", `/v1/routes/${free}/publish`);
  });

  it("plans only with a driver and a vehicle that can work", async () => {
    const routeId = await draft([await atHub()]);
    await ok(owner, "POST", `/v1/vehicles/${vehicleId}/status`, { status: "MAINTENANCE" });
    expect(await refused(dispatcher, "POST", `/v1/routes/${routeId}/publish`)).toBe(
      "VEHICLE_NOT_ACTIVE",
    );
    const van = await ok<{ id: string }>(owner, "POST", "/v1/vehicles", {
      plateNumber: `TU-${randomUUID().slice(0, 8)}`,
      type: "VAN",
    });
    await ok(dispatcher, "PATCH", `/v1/routes/${routeId}`, { vehicleId: van.id });
    await ok(owner, "POST", `/v1/drivers/${driver.driverId}/suspend`);
    expect(await refused(dispatcher, "POST", `/v1/routes/${routeId}/publish`)).toBe(
      "DRIVER_NOT_ACTIVE",
    );
    await ok(owner, "POST", `/v1/drivers/${driver.driverId}/activate`);
    await ok(dispatcher, "POST", `/v1/routes/${routeId}/publish`);
    expect(await refused(dispatcher, "PATCH", `/v1/routes/${routeId}`, { vehicleId: null })).toBe(
      "ROUTE_NOT_DRAFT",
    );
  });

  it("suggests the draft that passes nearest, with the reasons", async () => {
    const near = await draft([await atHub()]);
    const far = await draft([await atHub({ to: LA_MARSA })]);
    const extra = await atHub({ to: { lat: ARIANA.lat + 0.002, lng: ARIANA.lng } });
    const { data } = await ok<{
      data: { routeId: string; detourM: number; stopsAfter: number; fits: boolean }[];
    }>(dispatcher, "POST", "/v1/dispatch/suggest-routes", {
      legIds: [await legOf(extra)],
      plannedDate: tunisToday(),
    });
    expect(data.map((s) => s.routeId)).toEqual([near, far]);
    expect(data[0]).toMatchObject({ stopsAfter: 2, fits: true });
    expect(data[0]?.detourM).toBeLessThan(500);
  });

  it("follows the dispatcher's own order, and refuses a partial one", async () => {
    const routeId = await draft([await atHub(), await atHub({ to: LA_MARSA }), await atHub()]);
    const ids = (await manifest(owner, routeId)).stops.map((stop) => stop.id);
    const reversed = [...ids].reverse();
    const plan = await ok<Plan>(dispatcher, "POST", `/v1/routes/${routeId}/stops/order`, {
      stopIds: reversed,
    });
    expect(plan.stops.map((stop) => stop.id)).toEqual(reversed);
    expect(
      await refused(dispatcher, "POST", `/v1/routes/${routeId}/stops/order`, {
        stopIds: ids.slice(1),
      }),
    ).toBe("STOP_ORDER_INCOMPLETE");
  });

  it("pages the queue in due order and finds a parcel by what the caller reads out", async () => {
    const ids = [await atHub(), await atHub(), await atHub({ phone: "+21698123456" })];
    const seen: string[] = [];
    let cursor: string | null = "";
    while (cursor !== null) {
      const page: { data: QueueItem[]; page: { nextCursor: string | null } } = await ok(
        dispatcher,
        "GET",
        `/v1/dispatch/work-queue?limit=2${cursor === "" ? "" : `&cursor=${encodeURIComponent(cursor)}`}`,
      );
      seen.push(...page.data.map((item) => item.shipmentId));
      cursor = page.page.nextCursor;
    }
    expect(seen).toEqual(ids);
    expect((await queue("?q=98123456")).map((item) => item.shipmentId)).toEqual([ids[2]]);
    expect(await queue("?q=100%25")).toEqual([]);
    expect(await queue(`?hubId=${randomUUID()}`)).toEqual([]);
    expect(await refused(dispatcher, "GET", "/v1/dispatch/work-queue?cursor=nope")).toBe(
      "VALIDATION_FAILED",
    );
  });

  it("keeps the board to those who plan, and cash amounts from the dispatcher", async () => {
    const id = await atHub();
    const routeId = await publish([id]);
    for (const caller of [driverCaller, { tenantId, roles: ["MERCHANT"] as const, merchantId }]) {
      for (const path of ["overview", "work-queue", "exceptions", "map?plannedDate=2026-12-25"]) {
        expect(await refused(caller, "GET", `/v1/dispatch/${path}`)).toBe("FORBIDDEN");
      }
    }
    const [forDispatcher, forOwner] = [
      await manifest(dispatcher, routeId),
      await manifest(owner, routeId),
    ];
    expect(JSON.stringify(forDispatcher)).not.toContain("45000");
    expect(forOwner.summary.codExpected?.[0]?.amountMinor).toBe("45000");

    const note = (caller: TestCaller) =>
      ok<string>(caller, "GET", `/v1/routes/${routeId}/distribution-note?locale=fr`);
    expect(await note(dispatcher)).not.toContain("45,000");
    expect(await note(owner)).toContain("45,000");
  });

  it("puts what is waiting and the day's stops on the map", async () => {
    const [planned, waiting] = [await atHub(), await atHub({ to: LA_MARSA })];
    const routeId = await publish([planned]);
    const map = await ok<{
      hubs: { id: string }[];
      waiting: object[];
      stops: object[];
      truncated: boolean;
    }>(dispatcher, "GET", `/v1/dispatch/map?plannedDate=${tunisToday()}`);

    expect(map.hubs.map((hub) => hub.id)).toEqual([hubId]);
    expect(map.waiting).toEqual([
      {
        shipmentId: waiting,
        trackingNumber: (await shipment(waiting)).trackingNumber,
        needsReview: false,
        lat: expect.closeTo(LA_MARSA.lat, 5) as number,
        lng: expect.closeTo(LA_MARSA.lng, 5) as number,
      },
    ]);
    expect(map.stops).toMatchObject([{ routeId, sequence: 0, status: "PENDING" }]);
    expect(map.truncated).toBe(false);
    // A date nobody can be given is refused, not passed to the database.
    expect(await refused(dispatcher, "GET", "/v1/dispatch/map?plannedDate=2026-02-31")).toBe(
      "VALIDATION_FAILED",
    );
    expect(await refused(dispatcher, "GET", "/v1/routes?plannedDate=2026-02-31")).toBe(
      "VALIDATION_FAILED",
    );
  });

  it("tells the dispatchers watching when a parcel moves, and no other courier's", async () => {
    const gateway = app.nest.get(RealtimeGateway, { strict: false });
    const elsewhere = await createTenant(app.database.migrator, "elsewhere");
    tenants.push(elsewhere);
    const mine = await watch(gateway, tenantId);
    const theirs = await watch(gateway, elsewhere);

    const id = await atHub();
    await app.deliverEvents(tenantId);
    await expect
      .poll(() => {
        gateway.flushAll(new Date());
        return mine;
      })
      .toContainEqual({
        op: "shipment_updated",
        shipment: {
          id,
          trackingNumber: (await shipment(id)).trackingNumber,
          status: "AT_HUB",
        },
      });
    expect(theirs).toEqual([]);
  });

  /** Everything a dispatcher's open socket is sent. */
  async function watch(gateway: RealtimeGateway, watcherTenant: string): Promise<unknown[]> {
    const received: unknown[] = [];
    const { token } = await app.nest.get(TokenService, { strict: false }).issueAccessToken({
      userId: randomUUID(),
      tenantId: watcherTenant,
      actorType: "user",
      roles: ["DISPATCHER"],
      permissions: permissionsForRoles(["DISPATCHER"]),
      hubScope: [],
      merchantId: null,
      sessionId: randomUUID(),
    });
    const connection = await gateway.accept(
      {
        send: (data) => received.push(JSON.parse(data)),
        close: () => undefined,
        bufferedAmount: 0,
      },
      token,
    );
    expect(connection).not.toBeNull();
    return received;
  }

  it("counts what needs attention", async () => {
    await atHub();
    await parcel();
    expect(await ok(dispatcher, "GET", "/v1/dispatch/overview")).toEqual({
      ready: 1,
      notCollected: 1,
      inTransit: 0,
      addressesToCheck: 0,
      outWithoutRoute: 0,
      lateRoutes: 0,
      openExceptions: 0,
    });
  });
});
