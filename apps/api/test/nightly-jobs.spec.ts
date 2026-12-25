import { randomUUID } from "node:crypto";

import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { BooksCheckService } from "../src/modules/finance/index.js";
import { NightlyJobs, RetentionService } from "../src/modules/platform/index.js";
import type { NightlyTask } from "../src/modules/platform/index.js";
import { ProjectionCheckService } from "../src/modules/shipment/index.js";
import { asTenantId } from "../src/shared/database/index.js";
import { startTestApp } from "./app.harness.js";
import type { TestApp, TestCaller } from "./app.harness.js";
import {
  createTenant,
  deleteTenants,
  enableFeatures,
  seedDriverLogin,
  seedHub,
  seedMerchantRow,
  withTenantContext,
} from "./database.harness.js";
import type { DriverLogin } from "./database.harness.js";
import { financeServices } from "./finance.harness.js";
import type { FinanceServices } from "./finance.harness.js";
import { parcelAtTheDoor } from "./parcel.harness.js";
import { createTestValkey } from "./valkey.harness.js";

/**
 * What the worker does at night (docs/01-mvp-scope.md §2, docs/06 §9): deletes
 * what is past its time, and says so when the books or a parcel do not add up.
 */
describe("nightly jobs", () => {
  let app: TestApp;
  let finance: FinanceServices;
  const tenants: string[] = [];

  let tenantId: string;
  let driver: DriverLogin;
  let owner: TestCaller;

  beforeAll(async () => {
    app = await startTestApp();
    finance = financeServices(app.database);
  }, 240_000);

  afterAll(async () => {
    await deleteTenants(app.database.migrator, tenants);
    await app.close();
  });

  beforeEach(async () => {
    const { migrator } = app.database;
    tenantId = await createTenant(migrator, "nightly");
    tenants.push(tenantId);
    await enableFeatures(migrator, tenantId, ["COD_ENABLED"]);
    driver = await seedDriverLogin(migrator, tenantId);
    owner = { tenantId, roles: ["OWNER"], userId: randomUUID() };
  });

  async function deliverWithCash(codAmountMinor: number): Promise<string> {
    const id = await parcelAtTheDoor(app, {
      tenantId,
      merchantId: await seedMerchantRow(app.database.migrator, tenantId, "Boutique Nuit"),
      driverId: driver.driverId,
      codAmountMinor,
    });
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
    return id;
  }

  describe("the books", () => {
    async function broken(): Promise<string[]> {
      const { alerts = [] } = await new BooksCheckService(finance.db).run(asTenantId(tenantId));
      return alerts.map((alert) => alert.rule);
    }

    it("add up after a collection, a handover and a short count", async () => {
      const hubId = await seedHub(app.database.migrator, tenantId);
      await finance.collect(tenantId, { driverId: driver.driverId, amountMinor: "25000" });
      await finance.handOverAll(tenantId, driver.driverId, hubId);
      await finance.collect(tenantId, { driverId: driver.driverId, amountMinor: "9500" });

      expect(await broken()).toEqual([]);
    });

    it("say so when a balance is not the sum of its entries", async () => {
      await finance.collect(tenantId, { driverId: driver.driverId, amountMinor: "25000" });
      await withTenantContext(
        app.database.migrator,
        tenantId,
        (tx) => tx`update ledger_accounts set balance_minor = balance_minor - 1000
                    where account_type = 'DRIVER_CASH'`,
      );

      expect(await broken()).toEqual(["ledger.balance_drift"]);
    });

    it("say so when a parcel's cash never reached the ledger, once it is late", async () => {
      const id = await deliverWithCash(30_000);
      expect(await broken()).toEqual([]);

      await withTenantContext(
        app.database.migrator,
        tenantId,
        (tx) => tx`update shipments set updated_at = now() - interval '3 hours' where id = ${id}`,
      );
      expect(await broken()).toEqual(["cod.delivery_without_entry"]);
    });

    it("say so when a collection and its entry disagree", async () => {
      await finance.collect(tenantId, { driverId: driver.driverId, amountMinor: "25000" });
      await withTenantContext(
        app.database.migrator,
        tenantId,
        (tx) => tx`update cod_collections set amount_minor = 20000`,
      );

      expect(await broken()).toEqual(["cod.collection_without_entry"]);
    });

    it("say so when a driver holds cash and cash on delivery is off", async () => {
      await finance.collect(tenantId, { driverId: driver.driverId, amountMinor: "25000" });
      await withTenantContext(
        app.database.migrator,
        tenantId,
        (tx) => tx`update tenant_features set enabled = false where feature_key = 'COD_ENABLED'`,
      );

      expect(await broken()).toEqual(["cod.disabled_with_cash"]);
    });
  });

  it("finds a parcel whose status is not what its events say", async () => {
    const check = new ProjectionCheckService(finance.db);
    const id = await deliverWithCash(0);
    expect(await check.run(asTenantId(tenantId))).toEqual({ alerts: [], counts: { checked: 1 } });

    await withTenantContext(
      app.database.migrator,
      tenantId,
      (tx) => tx`update shipments set status = 'CANCELLED' where id = ${id}`,
    );
    const { alerts } = await check.run(asTenantId(tenantId));
    expect(alerts).toMatchObject([
      {
        rule: "shipment.status_drift",
        count: 1,
        examples: [{ shipmentId: id, status: "CANCELLED", expected: "DELIVERED" }],
      },
    ]);
  });

  it("deletes what is past its time, for this courier only", async () => {
    const { migrator, app: asApp } = app.database;
    const other = await createTenant(migrator, "nightly-other");
    tenants.push(other);
    for (const id of [tenantId, other]) {
      await withTenantContext(migrator, id, async (tx) => {
        await tx`
          insert into outbox (tenant_id, event_type, aggregate_type, aggregate_id, payload, published_at)
          select ${id}, 'test.happened', 'test', uuidv7(), '{}', now() - age
            from unnest(array[interval '8 days', interval '6 days', null]) as age`;
        await tx`
          insert into processed_events (tenant_id, consumer_group, event_id, event_type, processed_at)
          select ${id}, 'test', uuidv7(), 'test.happened', now() - age
            from unnest(array[interval '31 days', interval '29 days']) as age`;
        await tx`
          insert into notification_log (tenant_id, channel, template_key, locale, recipient, provider, created_at)
          select ${id}, 'SMS', 'test', 'fr', '+21620000001', 'console', now() - age
            from unnest(array[interval '91 days', interval '89 days']) as age`;
        await tx`
          insert into otp_codes (tenant_id, phone, code_hash, created_at, expires_at)
          select ${id}, '+21620000001', 'x', now() - age - interval '5 minutes', now() - age
            from unnest(array[interval '8 days', interval '0 days']) as age`;
      });
    }

    const { counts } = await new RetentionService(finance.db).run(asTenantId(tenantId));
    expect(counts).toEqual({
      outbox: 1,
      processed_events: 1,
      notification_log: 1,
      refresh_tokens: 0,
      otp_codes: 1,
    });

    const left = await withTenantContext(
      migrator,
      other,
      (tx) => tx<{ n: number }[]>`
        select (select count(*) from notification_log)::int + (select count(*) from otp_codes)::int as n`,
    );
    expect(left[0]?.n).toBe(4);

    // With no courier chosen it finds nothing, and the app still cannot delete.
    const none = await asApp<{ removed: string }[]>`select removed from purge_expired_rows(100)`;
    expect(none.every((row) => Number(row.removed) === 0)).toBe(true);
    await expect(asApp`delete from notification_log`).rejects.toThrow(/permission denied/);
  });

  describe("cash on delivery", () => {
    const turnOff = (): Promise<{ status: number; body: { code?: string } }> =>
      app.call(owner, "PUT", "/v1/features/COD_ENABLED", { enabled: false });

    it("cannot be turned off while a parcel's cash is not settled", async () => {
      await deliverWithCash(30_000);
      const refused = await turnOff();
      expect(refused.status).toBe(422);
      expect(refused.body.code).toBe("COD_IN_PROGRESS");
    });

    it("can be turned off when no cash is out", async () => {
      await deliverWithCash(0);
      expect((await turnOff()).status).toBeLessThan(300);
    });
  });

  describe("the schedule", () => {
    it("is set once, runs every tenant, and forgets a task that is gone", async () => {
      const valkey = await createTestValkey();
      const connection = new Redis(valkey.url, { maxRetriesPerRequest: null });
      const queue = new Queue("nightly", { connection });
      await queue.obliterate({ force: true });
      await queue.upsertJobScheduler("retired", { pattern: "0 0 * * *" }, { name: "retired" });

      const seen: string[] = [];
      const failing = randomUUID();
      const task: NightlyTask = {
        name: "probe",
        run: (id) => {
          seen.push(id);
          return Promise.resolve({ alerts: [{ rule: "probe.rule", count: 1, examples: [] }] });
        },
      };
      const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
      const jobs = new NightlyJobs(finance.db, connection, [task], logger);
      try {
        await jobs.start();
        const schedulers = await queue.getJobSchedulers();
        expect(schedulers.map((scheduler) => scheduler.key)).toEqual(["probe"]);
        const next = new Date(schedulers[0]?.next ?? 0);
        expect([next.getUTCHours(), next.getUTCMinutes(), next.getUTCSeconds()]).toEqual([
          2, 30, 0,
        ]);

        await queue.add("probe", {});
        await vi.waitFor(
          () => {
            expect(logger.info).toHaveBeenCalledWith(expect.anything(), "nightly task done");
          },
          { timeout: 20_000 },
        );
        expect(seen).toContain(tenantId);
        expect(logger.error).toHaveBeenCalledWith(
          expect.objectContaining({ tenantId, rule: "probe.rule" }),
          "nightly.alert: probe.rule",
        );

        // A task nobody knows fails, and says so.
        await queue.add(failing, {});
        await vi.waitFor(
          () => {
            expect(logger.error).toHaveBeenCalledWith(
              expect.objectContaining({ task: failing }),
              "nightly.failed: a task did not run",
            );
          },
          { timeout: 20_000 },
        );
      } finally {
        await jobs.onModuleDestroy();
        await queue.obliterate({ force: true });
        await queue.close();
        await connection.quit();
        await valkey.close();
      }
    }, 60_000);

    it("visits the other couriers when one fails, then reports the failure", async () => {
      const seen: string[] = [];
      const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
      const valkey = await createTestValkey();
      const jobs = new NightlyJobs(finance.db, valkey.client, [], logger);
      const second = await createTenant(app.database.migrator, "nightly-second");
      tenants.push(second);

      await expect(
        jobs.runTask({
          name: "probe",
          run: (id) => {
            seen.push(id);
            return id === tenantId ? Promise.reject(new Error("broken")) : Promise.resolve({});
          },
        }),
      ).rejects.toThrow(/1 of \d+ tenants failed/);
      expect(seen).toEqual(expect.arrayContaining([tenantId, second]));
      await valkey.close();
    });
  });
});
