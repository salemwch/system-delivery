import { Injectable } from "@nestjs/common";
import { and, inArray, sql } from "drizzle-orm";

import { DatabaseService, asTenantId } from "../../../shared/database/index.js";
import type { TenantTransaction } from "../../../shared/database/index.js";
import { BusinessRuleError } from "../../../shared/errors/index.js";
import { payloadUuid, payloadUuids } from "../../platform/index.js";
import type { ConsumedEvent, EventHandler } from "../../platform/index.js";
import { shipments } from "../domain/schema.js";
import type { CodStatus } from "../domain/shipment-status.js";

/** The consumer group this handler owns — stable, durable state in Valkey. */
const CONSUMER_GROUP = "cod-status";

const HANDLED_EVENTS: ReadonlySet<string> = new Set<string>([
  "cod.cash_remitted",
  "settlement.paid",
  "complaint.resolved",
]);

/** The parcels one UPDATE carries; a monthly settlement can hold thousands. */
const BATCH = 500;

/**
 * Moves a parcel's COD status along with its cash (domain §3.6 `codStatus`):
 * COLLECTED → REMITTED → SETTLED, or CANCELLED when a dispute gave it back.
 *
 * Nothing wrote it past COLLECTED before this, so a merchant could not tell a
 * parcel they had been paid for from one whose cash was still with a driver.
 *
 * ⚠️ A projection for people to read. Finance decides from its own ledger and
 * collections, never from this column, so a late event delays a label, not money.
 *
 * Each step only moves forward, and names the states it may leave. Redelivered or
 * out-of-order events therefore match nothing and change nothing.
 */
@Injectable()
export class CodStatusEventHandler implements EventHandler {
  readonly consumerGroup = CONSUMER_GROUP;

  constructor(private readonly database: DatabaseService) {}

  handles(eventType: string): boolean {
    return HANDLED_EVENTS.has(eventType);
  }

  async handle(event: ConsumedEvent): Promise<void> {
    const tenantId = asTenantId(event.tenantId);
    if (event.eventType === "cod.cash_remitted") {
      const shipmentIds = payloadUuids(event.payload["shipmentIds"]);
      if (shipmentIds === null) {
        throw malformed(event, "shipmentIds");
      }
      await this.database.withTenant(
        (tx) => advance(tx, shipmentIds, ["COLLECTED"], "REMITTED"),
        tenantId,
      );
      return;
    }

    if (event.eventType === "settlement.paid") {
      const settlementId = payloadUuid(event.payload["settlementId"]);
      if (settlementId === null) {
        throw malformed(event, "settlementId");
      }
      await this.database.withTenant(async (tx) => {
        // Read here rather than carried in the event, which would otherwise hold
        // every parcel of a month's payment.
        const lines = await tx.execute<{ shipment_id: string }>(sql`
          select shipment_id from settlement_shipments where settlement_id = ${settlementId}`);
        await advance(
          tx,
          lines.map((line) => line.shipment_id),
          ["COLLECTED", "REMITTED"],
          "SETTLED",
        );
      }, tenantId);
      return;
    }

    if (event.eventType === "complaint.resolved" && event.payload["codReversed"] === true) {
      const shipmentId = payloadUuid(event.payload["shipmentId"]);
      if (shipmentId === null) {
        throw malformed(event, "shipmentId");
      }
      await this.database.withTenant(
        (tx) => advance(tx, [shipmentId], ["COLLECTED", "REMITTED", "SETTLED"], "CANCELLED"),
        tenantId,
      );
    }
  }
}

async function advance(
  tx: TenantTransaction,
  shipmentIds: readonly string[],
  from: readonly CodStatus[],
  to: CodStatus,
): Promise<void> {
  for (let start = 0; start < shipmentIds.length; start += BATCH) {
    await tx
      .update(shipments)
      .set({ codStatus: to, updatedAt: sql`now()` })
      .where(
        and(
          inArray(shipments.id, shipmentIds.slice(start, start + BATCH)),
          inArray(shipments.codStatus, [...from]),
        ),
      );
  }
}

/** A producer bug: thrown so it retries and dead-letters, never vanishes. */
function malformed(event: ConsumedEvent, field: string): BusinessRuleError {
  return new BusinessRuleError(
    "COD_STATUS_EVENT_MALFORMED",
    `${event.eventType} ${event.eventId} is missing ${field}`,
  );
}
