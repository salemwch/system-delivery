import { randomUUID } from "node:crypto";

import { CodCollectionService } from "../src/modules/finance/application/cod-collection.service.js";
import { DriverCashService } from "../src/modules/finance/application/driver-cash.service.js";
import { LedgerEventHandler } from "../src/modules/finance/application/ledger-event.handler.js";
import { LedgerService } from "../src/modules/finance/application/ledger.service.js";
import { ReconciliationService } from "../src/modules/finance/application/reconciliation.service.js";
import { RemittanceService } from "../src/modules/finance/application/remittance.service.js";
import type {
  PostedRemittance,
  RemittanceContext,
} from "../src/modules/finance/application/remittance.service.js";
import { SettlementService } from "../src/modules/finance/application/settlement.service.js";
import { AuditService } from "../src/modules/platform/application/audit.service.js";
import { OperatingConfigService } from "../src/modules/platform/application/operating-config.service.js";
import { TenantService } from "../src/modules/platform/application/tenant.service.js";
import { OutboxService } from "../src/modules/platform/index.js";
import type { ConsumedEvent } from "../src/modules/platform/index.js";
import { DatabaseService } from "../src/shared/database/database.service.js";
import { localToday } from "../src/shared/database/index.js";
import { TenantContext, asTenantId } from "../src/shared/database/tenant-context.js";
import { CurrencyService } from "../src/shared/money/index.js";
import type { TestDatabase } from "./database.harness.js";

/** The finance services, wired as `FinanceModule` wires them. */
export function financeServices(database: TestDatabase) {
  const db = new DatabaseService(database.app);
  const currency = new CurrencyService(db);
  const ledger = new LedgerService(db);
  const collections = new CodCollectionService(ledger);
  const outbox = new OutboxService();
  const audit = new AuditService(db);
  const tenants = new TenantService(db, outbox, new OperatingConfigService(db), audit);
  const handler = new LedgerEventHandler(db, collections);
  const remittances = new RemittanceService(
    db,
    ledger,
    collections,
    currency,
    outbox,
    audit,
    tenants,
  );

  /** Runs as the system inside one tenant. */
  function asTenant<T>(tenantId: string, fn: () => Promise<T>): Promise<T> {
    return TenantContext.run({ tenantId: asTenantId(tenantId), actorType: "system" }, fn);
  }

  /** One delivery's cash, as the worker records it. Returns the parcel. */
  async function collect(tenantId: string, fields: CollectedFields): Promise<string> {
    const event = codCollectedEvent(tenantId, fields);
    await handler.handle(event);
    return String(event.payload["shipmentId"]);
  }

  /** The driver hands over exactly what is expected and the hub counts it right. */
  async function handOverAll(
    tenantId: string,
    driverId: string,
    hubId: string,
  ): Promise<PostedRemittance> {
    return asTenant(tenantId, async () => {
      const { balance } = await db.withTenant(async (tx) => ({
        balance: await ledger.balanceOf(tx, tenantId, "TND", {
          ownerType: "DRIVER",
          ownerId: driverId,
          accountType: "DRIVER_CASH",
        }),
      }));
      const { remittance } = await remittances.submit(
        { driverId, hubId, declaredAmountMinor: balance.toString(), currency: "TND" },
        staffContext(),
      );
      return remittances.confirm(
        remittance.id,
        { countedAmountMinor: remittance.expectedAmountMinor },
        staffContext(),
      );
    });
  }

  return {
    db,
    currency,
    ledger,
    collections,
    audit,
    tenants,
    handler,
    remittances,
    settlements: new SettlementService(db, ledger, currency, outbox, audit, tenants),
    reconciliation: new ReconciliationService(db, tenants),
    driverCash: new DriverCashService(db, ledger, collections, audit, tenants),
    asTenant,
    collect,
    handOverAll,
  };
}
export type FinanceServices = ReturnType<typeof financeServices>;

/** Staff who work at every hub. */
export function staffContext(overrides: Partial<RemittanceContext> = {}): RemittanceContext {
  return { actorUserId: randomUUID(), actorIsDriver: false, hubScope: [], ...overrides };
}

/** Today on the courier's calendar: test tenants are in Tunis. */
export function tunisToday(): string {
  return localToday("Africa/Tunis");
}

export interface CollectedFields {
  readonly driverId?: string;
  readonly merchantId?: string;
  readonly shipmentId?: string | null;
  readonly amountMinor?: string;
  readonly currency?: string;
  readonly occurredAt?: Date;
}

export function codCollectedEvent(tenantId: string, fields: CollectedFields): ConsumedEvent {
  return {
    streamId: "0-1",
    seq: 1n,
    eventId: randomUUID(),
    tenantId,
    eventType: "cod.collected",
    eventVersion: 1,
    aggregateType: "shipment",
    aggregateId: randomUUID(),
    occurredAt: fields.occurredAt ?? new Date(),
    correlationId: null,
    causationId: null,
    deliveryCount: 1,
    traceparent: null,
    tracestate: null,
    payload: {
      ...(fields.shipmentId === null ? {} : { shipmentId: fields.shipmentId ?? randomUUID() }),
      ...(fields.driverId === undefined ? {} : { driverId: fields.driverId }),
      ...(fields.merchantId === undefined ? {} : { merchantId: fields.merchantId }),
      amountMinor: fields.amountMinor ?? "12500",
      currency: fields.currency ?? "TND",
    },
  };
}
