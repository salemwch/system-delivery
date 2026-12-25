import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { ShipmentService } from "../src/modules/shipment/index.js";
import { TenantContext, asTenantId } from "../src/shared/database/tenant-context.js";
import { startTestApp } from "./app.harness.js";
import type { TestApp, TestCaller } from "./app.harness.js";
import {
  createTenant,
  deleteTenants,
  seedDriverLogin,
  seedHub,
  seedMerchantRow,
  withTenantContext,
} from "./database.harness.js";
import type { DriverLogin } from "./database.harness.js";
import { tunisToday } from "./finance.harness.js";

/**
 * COD cash from the doorstep to the merchant's account, over HTTP, in the real
 * application (docs/02-domain-model.md §3.13, §3.16; docs/05-api-contracts.md §7).
 *
 * Over HTTP deliberately. The cash endpoints answered 500 in production because
 * a `bigint` reached `JSON.stringify`, and every service-level test passed.
 */
describe("COD money flow over HTTP", () => {
  let app: TestApp;
  const tenants: string[] = [];

  let tenantId: string;
  let merchantId: string;
  let hubId: string;
  let driver: DriverLogin;
  let owner: TestCaller;
  let finance: TestCaller;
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
    tenantId = await createTenant(migrator, "money");
    tenants.push(tenantId);
    [merchantId, hubId, driver] = [
      await seedMerchantRow(migrator, tenantId, "Boutique Money"),
      await seedHub(migrator, tenantId),
      await seedDriverLogin(migrator, tenantId),
    ];
    owner = { tenantId, roles: ["OWNER"], userId: randomUUID() };
    finance = { tenantId, roles: ["FINANCE"], userId: randomUUID() };
    driverCaller = { tenantId, roles: ["DRIVER"], userId: driver.userId };
  });

  /** A COD parcel in this driver's hands, at the recipient's door. */
  async function atTheDoor(codAmountMinor: number, forMerchant = merchantId): Promise<string> {
    const shipments = app.nest.get(ShipmentService, { strict: false });
    const ctx = { actor: { actorType: "DISPATCHER" as const, actorId: randomUUID() } };
    const { driverId } = driver;
    return TenantContext.run({ tenantId: asTenantId(tenantId), actorType: "system" }, async () => {
      const { id } = await shipments.create(
        {
          idempotencyKey: randomUUID(),
          merchantId: forMerchant,
          senderName: "Boutique",
          senderPhone: "+21620000001",
          origin: {
            rawInput: "Tunis",
            countryCode: "TN",
            coordinates: { lat: 36.8, lng: 10.18 },
          },
          recipientName: "Ahmed",
          recipientPhone: `+2162${String(Math.floor(Math.random() * 1_000_000)).padStart(6, "0")}`,
          destination: {
            rawInput: "Sfax",
            countryCode: "TN",
            coordinates: { lat: 34.74, lng: 10.76 },
          },
          currency: "TND",
          codAmountMinor,
        },
        ctx,
      );
      await shipments.recordEvent(id, { eventType: "assigned", idempotencyKey: randomUUID() }, ctx);
      await shipments.recordPickup(id, { idempotencyKey: randomUUID(), driverId }, ctx);
      await shipments.recordEvent(
        id,
        { eventType: "out_for_delivery", idempotencyKey: randomUUID(), driverId },
        ctx,
      );
      return id;
    });
  }

  /** The driver delivers it and takes the cash. */
  async function deliver(codAmountMinor: number, forMerchant = merchantId): Promise<string> {
    const id = await atTheDoor(codAmountMinor, forMerchant);
    const delivered = await app.call(driverCaller, "POST", `/v1/shipments/${id}/deliver`, {
      idempotencyKey: randomUUID(),
      codCollected: true,
      pod: { podType: "id_check", recipientName: "Ahmed" },
    });
    expect(delivered.status, JSON.stringify(delivered.body)).toBe(200);
    return id;
  }

  /** Expects this status, and returns the body. */
  async function ok<T = Record<string, unknown>>(
    caller: TestCaller,
    method: "GET" | "POST",
    url: string,
    payload?: object,
    status = method === "POST" ? [200, 201] : [200],
  ): Promise<T> {
    const response = await app.call<T>(caller, method, url, payload);
    expect(status, `${method} ${url}: ${JSON.stringify(response.body)}`).toContain(response.status);
    return response.body;
  }

  interface Remittance {
    readonly id: string;
    readonly status: string;
    readonly expectedAmountMinor: string;
    readonly shipmentIds: string[];
    readonly driverBalanceAfter: { readonly amountMinor: string };
  }

  function handOver(declaredAmountMinor: string, extra: object = {}): Promise<Remittance> {
    return ok<Remittance>(driverCaller, "POST", "/v1/finance/remittances", {
      driverId: driver.driverId,
      hubId,
      declaredAmountMinor,
      currency: "TND",
      ...extra,
    });
  }

  const count = (id: string, countedAmountMinor: string, extra: object = {}): Promise<Remittance> =>
    ok<Remittance>(owner, "POST", `/v1/finance/remittances/${id}/confirm`, {
      countedAmountMinor,
      ...extra,
    });

  interface Settlement {
    readonly id: string;
    readonly status: string;
    readonly grossCodAmountMinor: string;
    readonly adjustmentsMinor: string;
    readonly netPayableMinor: string;
    readonly shipmentCount: number;
  }

  const draftBody = (): object => ({
    merchantId,
    periodFrom: tunisToday(),
    periodTo: tunisToday(),
    currency: "TND",
  });
  const draft = (extra: object = {}): Promise<Settlement> =>
    ok<Settlement>(finance, "POST", "/v1/finance/settlements", { ...draftBody(), ...extra });

  async function pay(id: string): Promise<Settlement> {
    await ok(owner, "POST", `/v1/finance/settlements/${id}/approve`);
    return ok<Settlement>(owner, "POST", `/v1/finance/settlements/${id}/mark-paid`, {
      paymentMethod: "BANK_TRANSFER",
      paymentReference: "VIR-1",
    });
  }

  async function codStatusOf(shipmentId: string): Promise<string | undefined> {
    const rows = await withTenantContext(
      app.database.migrator,
      tenantId,
      (tx) =>
        tx<{ cod_status: string }[]>`select cod_status from shipments where id = ${shipmentId}`,
    );
    return rows[0]?.cod_status;
  }

  /** A recipient disputes the cash, and the courier gives it back. */
  async function refund(shipmentId: string): Promise<{ status: number; code: unknown }> {
    const { id } = await ok<{ id: string }>(owner, "POST", "/v1/complaints", {
      idempotencyKey: randomUUID(),
      type: "COD_DISPUTE",
      description: "Paid twice",
      raisedByType: "STAFF",
      shipmentId,
    });
    const response = await app.call(owner, "POST", `/v1/complaints/${id}/transition`, {
      status: "RESOLVED",
      resolution: "Refunded",
      reverseCod: true,
      idempotencyKey: randomUUID(),
    });
    return { status: response.status, code: response.body["code"] };
  }

  it("carries one day's cash from the door to the merchant, and closes at zero", async () => {
    const [first, second] = [await deliver(45_500), await deliver(20_000)];
    await app.deliverEvents(tenantId);

    // In the field, by driver, on the courier's own calendar day.
    const field = await ok(owner, "GET", "/v1/finance/cash-in-field");
    expect(field).toMatchObject({
      total: { amountMinor: "65500", currency: "TND", currencyExponent: 3 },
      byDriver: [{ driverId: driver.driverId, amountMinor: "65500", overdue: false }],
    });
    const open = await ok(owner, "GET", "/v1/finance/reconciliation");
    expect(open).toMatchObject({
      date: tunisToday(),
      collectedMinor: "65500",
      collectedCount: 2,
      outstandingMinor: "65500",
      reconciled: false,
    });

    const handover = await handOver("65500");
    expect(handover).toMatchObject({ status: "SUBMITTED", expectedAmountMinor: "65500" });
    expect([...handover.shipmentIds].sort()).toEqual([first, second].sort());

    const counted = await count(handover.id, "65500");
    expect(counted).toMatchObject({
      status: "CONFIRMED",
      varianceMinor: "0",
      varianceDirection: null,
      driverBalanceAfter: { amountMinor: "0" },
    });
    await app.deliverEvents(tenantId);
    expect(await codStatusOf(first)).toBe("REMITTED");

    expect(await ok(owner, "GET", "/v1/finance/reconciliation")).toMatchObject({
      remittedMinor: "65500",
      varianceMinor: "0",
      outstandingMinor: "0",
      reconciled: true,
    });

    expect(await ok(finance, "GET", "/v1/finance/settlements/eligible")).toMatchObject({
      currency: "TND",
      data: [{ merchantId, settleableMinor: "65500", settleableCount: 2, awaitingMinor: "0" }],
    });
    const settlement = await draft({ deliveryFeesMinor: "14000" });
    expect(settlement).toMatchObject({
      status: "DRAFT",
      grossCodAmountMinor: "65500",
      netPayableMinor: "51500",
      merchantName: "Boutique Money",
      shipmentCount: 2,
    });
    expect(await pay(settlement.id)).toMatchObject({ status: "PAID", paymentReference: "VIR-1" });
    await app.deliverEvents(tenantId);
    expect(await codStatusOf(first)).toBe("SETTLED");
    expect(await codStatusOf(second)).toBe("SETTLED");

    // The merchant sees they were paid, line by line.
    const merchant: TestCaller = { tenantId, roles: ["MERCHANT"], merchantId };
    expect(await ok(merchant, "GET", "/v1/finance/settlements")).toMatchObject({
      data: [{ id: settlement.id, status: "PAID", netPayableMinor: "51500" }],
    });
    const lines = await ok<{ data: { amountMinor: string }[] }>(
      merchant,
      "GET",
      `/v1/finance/settlements/${settlement.id}/shipments`,
    );
    expect(lines.data.map((line) => line.amountMinor).sort()).toEqual(["20000", "45500"]);
    expect(await ok(merchant, "GET", "/v1/shipments/dashboard")).toMatchObject({
      codCollectedMinor: "65500",
      codSettledMinor: "65500",
      codOwedMinor: "0",
    });
  });

  describe("the handover", () => {
    it("counts cash the ledger consumer has not reached yet, once", async () => {
      // The worker is down: no event is delivered before the driver hands over.
      await deliver(30_000);
      const handover = await handOver("30000");
      expect(handover.expectedAmountMinor).toBe("30000");
      await count(handover.id, "30000");

      // The worker comes back and replays the collection: nothing is posted twice.
      await app.deliverEvents(tenantId);
      expect(await ok(owner, "GET", `/v1/finance/drivers/${driver.driverId}/cash`)).toMatchObject({
        balance: { amountMinor: "0" },
        unremittedCount: 0,
        carriedMinor: "0",
      });
    });

    it("does not expect the same cash in two open handovers", async () => {
      await deliver(10_000);
      await handOver("10000");
      const again = await app.call(driverCaller, "POST", "/v1/finance/remittances", {
        driverId: driver.driverId,
        hubId,
        declaredAmountMinor: "0",
        currency: "TND",
      });
      expect(again).toMatchObject({ status: 422, body: { code: "NOTHING_TO_REMIT" } });

      await deliver(5_000);
      expect((await handOver("5000")).expectedAmountMinor).toBe("5000");
    });

    it("asks why when more is handed over than expected", async () => {
      await deliver(10_000);
      const body = {
        driverId: driver.driverId,
        hubId,
        declaredAmountMinor: "12000",
        currency: "TND",
      };
      expect(await app.call(driverCaller, "POST", "/v1/finance/remittances", body)).toMatchObject({
        status: 422,
        body: { code: "OVER_REMITTANCE_REASON_REQUIRED" },
      });
      expect(await handOver("12000", { notes: "Repaying Monday" })).toMatchObject({
        notes: "Repaying Monday",
      });
    });

    it("carries a shortage on the driver, never on the merchant", async () => {
      await deliver(10_000);
      const handover = await handOver("10000");
      const refused = await app.call(
        owner,
        "POST",
        `/v1/finance/remittances/${handover.id}/confirm`,
        { countedAmountMinor: "9000" },
      );
      expect(refused).toMatchObject({ status: 422, body: { code: "VARIANCE_REASON_REQUIRED" } });

      expect(await count(handover.id, "9000", { varianceReason: "1.000 missing" })).toMatchObject({
        varianceMinor: "-1000",
        varianceDirection: "SHORTAGE",
        driverBalanceAfter: { amountMinor: "1000" },
        recentVariances: { count: 1, netMinor: "-1000" },
      });
      expect(await draft()).toMatchObject({ grossCodAmountMinor: "10000" });
    });

    it("posts the money a resolved dispute settled on", async () => {
      await deliver(10_000);
      const handover = await handOver("10000");
      await ok(owner, "POST", `/v1/finance/remittances/${handover.id}/dispute`, {
        reason: "Driver says 10, I count 8",
        countedAmountMinor: "8000",
      });
      // Held: not payable, and still the driver's.
      const held = await app.call(finance, "POST", "/v1/finance/settlements", draftBody());
      expect(held).toMatchObject({ status: 422, body: { code: "NOTHING_TO_SETTLE" } });

      const resolved = await ok(finance, "POST", `/v1/finance/remittances/${handover.id}/resolve`, {
        countedAmountMinor: "9500",
        resolution: "Recount with both present",
      });
      expect(resolved).toMatchObject({
        status: "RESOLVED",
        varianceMinor: "-500",
        driverBalanceAfter: { amountMinor: "500" },
        resolution: "Recount with both present",
      });
      expect(await draft()).toMatchObject({ grossCodAmountMinor: "10000" });
    });

    it("is refused to the hub operator of another hub, and to whoever carried the cash", async () => {
      await deliver(10_000);
      const handover = await handOver("10000");
      const otherHub = await seedHub(app.database.migrator, tenantId);
      const elsewhere: TestCaller = {
        tenantId,
        roles: ["HUB_OPERATOR"],
        hubScope: [otherHub],
      };
      const url = `/v1/finance/remittances/${handover.id}`;
      expect((await app.call(elsewhere, "GET", url)).status).toBe(404);
      expect(await ok(elsewhere, "GET", "/v1/finance/remittances")).toMatchObject({ data: [] });
      const theirs = { ...elsewhere, hubScope: [hubId] };
      expect(await ok(theirs, "GET", "/v1/finance/remittances?status=OPEN")).toMatchObject({
        data: [{ id: handover.id, driverName: "Test Driver" }],
      });

      // The driver who also holds a hub role cannot count their own cash.
      const own: TestCaller = { tenantId, roles: ["HUB_OPERATOR"], userId: driver.userId };
      const counted = await app.call(own, "POST", `${url}/confirm`, {
        countedAmountMinor: "10000",
      });
      expect(counted.status).toBe(403);
    });
  });

  describe("the settlement", () => {
    it("never pays for cash no hub has counted", async () => {
      await deliver(10_000);
      await app.deliverEvents(tenantId);
      const early = await app.call(finance, "POST", "/v1/finance/settlements", draftBody());
      expect(early).toMatchObject({ status: 422, body: { code: "NOTHING_TO_SETTLE" } });
      expect(await ok(finance, "GET", "/v1/finance/settlements/eligible")).toMatchObject({
        data: [{ merchantId, settleableMinor: "0", awaitingMinor: "10000", awaitingCount: 1 }],
      });
    });

    it("is stale once one of its parcels is refunded, and re-drafts without it", async () => {
      const [refunded] = [await deliver(10_000), await deliver(4_000)];
      await count((await handOver("14000")).id, "14000");
      const first = await draft();
      expect(await refund(refunded)).toMatchObject({ status: 200 });

      const approval = await app.call(owner, "POST", `/v1/finance/settlements/${first.id}/approve`);
      expect(approval).toMatchObject({ status: 409, body: { code: "SETTLEMENT_STALE" } });
      await ok(finance, "POST", `/v1/finance/settlements/${first.id}/cancel`);
      expect(await draft()).toMatchObject({ grossCodAmountMinor: "4000", shipmentCount: 1 });
      await app.deliverEvents(tenantId);
      expect(await codStatusOf(refunded)).toBe("CANCELLED");
    });

    it("takes back a refund already paid out from the next payment", async () => {
      const paidThenRefunded = await deliver(10_000);
      await count((await handOver("10000")).id, "10000");
      await pay((await draft()).id);
      expect(await refund(paidThenRefunded)).toMatchObject({ status: 200 });

      await deliver(25_000);
      await count((await handOver("25000")).id, "25000");
      expect(await ok(finance, "GET", "/v1/finance/settlements/eligible")).toMatchObject({
        data: [{ settleableMinor: "25000", recoverableMinor: "10000" }],
      });
      const next = await draft();
      expect(next).toMatchObject({
        grossCodAmountMinor: "25000",
        adjustmentsMinor: "-10000",
        netPayableMinor: "15000",
      });
      const lines = await ok<{ data: { amountMinor: string; recovered: boolean }[] }>(
        finance,
        "GET",
        `/v1/finance/settlements/${next.id}/shipments`,
      );
      expect(lines.data).toContainEqual(
        expect.objectContaining({ amountMinor: "-10000", recovered: true }),
      );
      await pay(next.id);
      // Everything owed was paid, everything taken back was taken back.
      expect(await ok(owner, "GET", "/v1/finance/cash-in-field")).toMatchObject({
        total: { amountMinor: "0" },
        owedToMerchants: { amountMinor: "0" },
      });
    });

    it("is not drafted by a merchant or a commercial, and hides its drafts from the merchant", async () => {
      await deliver(10_000);
      await count((await handOver("10000")).id, "10000");
      const { id } = await draft();
      const merchant: TestCaller = { tenantId, roles: ["MERCHANT"], merchantId };
      const commercial: TestCaller = { tenantId, roles: ["COMMERCIAL"] };
      for (const caller of [merchant, commercial]) {
        expect(
          (await app.call(caller, "POST", "/v1/finance/settlements", draftBody())).status,
        ).toBe(403);
        expect((await app.call(caller, "GET", "/v1/finance/remittances")).status).toBe(403);
      }
      expect(await ok(merchant, "GET", "/v1/finance/settlements")).toMatchObject({ data: [] });
      expect((await app.call(merchant, "GET", `/v1/finance/settlements/${id}`)).status).toBe(404);
    });
  });

  describe("a refund takes the cash from whoever holds it", () => {
    it("from the driver before a handover, and waits while one is being counted", async () => {
      const [withDriver, inHandover] = [await deliver(7_000), await deliver(3_000)];
      await app.deliverEvents(tenantId);
      expect(await refund(withDriver)).toMatchObject({ status: 200 });

      const handover = await handOver("3000");
      expect(handover.expectedAmountMinor).toBe("3000");
      expect(await refund(inHandover)).toMatchObject({
        status: 409,
        code: "COD_HANDOVER_IN_PROGRESS",
      });
    });

    it("from the hub once it has counted it, leaving the driver at zero", async () => {
      const shipmentId = await deliver(7_000);
      await count((await handOver("7000")).id, "7000");
      expect(await refund(shipmentId)).toMatchObject({ status: 200 });
      expect(await ok(owner, "GET", `/v1/finance/drivers/${driver.driverId}/cash`)).toMatchObject({
        balance: { amountMinor: "0" },
        carriedMinor: "0",
      });
      expect(await refund(shipmentId)).toMatchObject({ status: 409, code: "COD_ALREADY_REVERSED" });
    });
  });

  describe("writing off a difference", () => {
    const adjust = (caller: TestCaller, body: object) =>
      app.call(caller, "POST", `/v1/finance/drivers/${driver.driverId}/cash-adjustments`, {
        direction: "SHORTAGE",
        reason: "Agreed with the driver",
        idempotencyKey: randomUUID(),
        ...body,
      });

    it("covers only what no parcel explains, once per key, and never by the driver", async () => {
      await deliver(10_000);
      const handover = await handOver("10000");
      await count(handover.id, "9000", { varianceReason: "Short" });
      await deliver(5_000);
      await app.deliverEvents(tenantId);

      // 6.000 in the driver's name, but 5.000 of it is a parcel's cash.
      expect(await adjust(owner, { amountMinor: "1500" })).toMatchObject({
        status: 422,
        body: { code: "ADJUSTMENT_EXCEEDS_DIFFERENCE" },
      });
      const key = randomUUID();
      const done = await adjust(owner, { amountMinor: "1000", idempotencyKey: key });
      expect(done).toMatchObject({
        status: 200,
        body: { balance: { amountMinor: "5000" }, carriedMinor: "0", unremittedCount: 1 },
      });
      expect(await adjust(owner, { amountMinor: "1000", idempotencyKey: key })).toMatchObject({
        status: 200,
        body: { balance: { amountMinor: "5000" } },
      });
      expect(await adjust(owner, { amountMinor: "900", idempotencyKey: key })).toMatchObject({
        status: 422,
        body: { code: "IDEMPOTENCY_KEY_REUSED" },
      });
      expect((await adjust(driverCaller, { amountMinor: "1" })).status).toBe(403);
    });
  });

  it("shows a driver their own cash, before and after the hub counts it", async () => {
    interface Wallet {
      readonly driverId: string;
      readonly toHandOver: { readonly amountMinor: string; readonly currencyExponent: number };
      readonly pendingMinor: string;
      readonly carriedMinor: string;
      readonly unremittedCount: number;
      readonly handovers: { status: string; countedAmountMinor: string | null }[];
      readonly hubs: { id: string }[];
    }
    const wallet = (): Promise<Wallet> => ok<Wallet>(driverCaller, "GET", "/v1/finance/me/cash");

    await deliver(12_500);
    await deliver(7_500);
    // No events delivered: the phone must not show less than the hub will expect.
    expect(await wallet()).toMatchObject({
      driverId: driver.driverId,
      toHandOver: { amountMinor: "20000", currencyExponent: 3 },
      unremittedCount: 2,
      hubs: [{ id: hubId }],
    });

    const { id } = await handOver("19000");
    expect(await wallet()).toMatchObject({
      toHandOver: { amountMinor: "0" },
      pendingMinor: "20000",
      unremittedCount: 0,
      handovers: [{ status: "SUBMITTED", countedAmountMinor: null }],
    });

    await count(id, "19000", { varianceReason: "one note missing" });
    expect(await wallet()).toMatchObject({
      toHandOver: { amountMinor: "1000" },
      pendingMinor: "0",
      carriedMinor: "1000",
      handovers: [{ status: "CONFIRMED", countedAmountMinor: "19000" }],
    });

    // Nobody else has one: not a hub's clerk, not a login that is no driver.
    const counter: TestCaller = { tenantId, roles: ["HUB_OPERATOR"], userId: randomUUID() };
    expect((await app.call(counter, "GET", "/v1/finance/me/cash")).status).toBe(403);
    expect((await app.call(owner, "GET", "/v1/finance/me/cash")).status).toBe(403);
  });

  it("shows a merchant their own numbers, not the whole courier's", async () => {
    const other = await seedMerchantRow(app.database.migrator, tenantId, "Another shop");
    await deliver(10_000);
    await deliver(99_000, other);

    const mine = await ok(
      { tenantId, roles: ["MERCHANT"], merchantId },
      "GET",
      "/v1/shipments/dashboard",
    );
    expect(mine).toMatchObject({
      totalShipments: 1,
      todayDelivered: 1,
      codCollectedMinor: "10000",
      codOwedMinor: "10000",
    });
    expect(await ok(owner, "GET", "/v1/shipments/dashboard")).toMatchObject({
      todayDelivered: 2,
      codCollectedMinor: "109000",
    });
  });

  it("keeps the books out of a merchant's or commercial's reach in the database", async () => {
    await deliver(10_000);
    await count((await handOver("10000")).id, "10000");
    const visible = async (scope: string, id: string): Promise<Record<string, number>> =>
      app.database.app.begin(async (tx) => {
        await tx`select set_config('app.current_tenant_id', ${tenantId}, true)`;
        await tx`select set_config(${scope}, ${id}, true)`;
        const rows = await tx<{ name: string; n: number }[]>`
          select 'remittances' as name, count(*)::int as n from cod_remittances
          union all select 'accounts', count(*)::int from ledger_accounts
          union all select 'entries', count(*)::int from ledger_entries
          union all select 'collections', count(*)::int from cod_collections`;
        return Object.fromEntries(rows.map((row) => [row.name, row.n]));
      });
    const hidden = { remittances: 0, accounts: 0, entries: 0 };
    expect(await visible("app.current_merchant_id", merchantId)).toEqual({
      ...hidden,
      collections: 1,
    });
    expect(await visible("app.current_merchant_id", randomUUID())).toEqual({
      ...hidden,
      collections: 0,
    });
    expect(await visible("app.current_account_manager_id", randomUUID())).toEqual({
      ...hidden,
      collections: 0,
    });
    expect(await visible("app.current_driver_id", randomUUID())).toMatchObject({
      remittances: 0,
      collections: 0,
    });
  });
});
