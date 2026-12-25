import { Injectable } from "@nestjs/common";

import { DatabaseService, asTenantId } from "../../../shared/database/index.js";
import { BusinessRuleError } from "../../../shared/errors/index.js";
import { payloadBigint, payloadString, payloadUuid } from "../../platform/index.js";
import type { ConsumedEvent, EventHandler } from "../../platform/index.js";
import { CodCollectionService } from "./cod-collection.service.js";

/** The consumer group this handler owns — stable, durable state in Valkey. */
const CONSUMER_GROUP = "ledger";

/** The events that move money into the ledger (event-storming §P5). */
const HANDLED_EVENTS: ReadonlySet<string> = new Set<string>(["cod.collected"]);

/**
 * Posts the double-entry consequences of money events (docs/03-event-storming.md
 * §P5, `cod.collected`). This is the finance module's {@link EventHandler}: the
 * generic stream consumer drives it (having deduped on eventId), running as dp_app
 * with tenant context set per event, so the ledger writes are RLS-scoped.
 *
 * It reads everything from the SELF-CONTAINED event payload (§2.2) and never
 * imports `shipment` (context-map §3.11 — finance is Layer 3, depends only on
 * lower layers). Unlike notification, a money event it cannot process is NOT
 * silently skipped: it THROWS, so a malformed `cod.collected` is retried and then
 * dead-lettered for a human — losing a financial record is never acceptable.
 *
 * `cod.collected` → DEBIT driver_cash, CREDIT merchant_payable (domain §3.15), and
 * the collection's row. A parcel is recorded once, so a redelivery is a clean no-op
 * even if the handler and its ack commit separately.
 */
@Injectable()
export class LedgerEventHandler implements EventHandler {
  readonly consumerGroup = CONSUMER_GROUP;

  constructor(
    private readonly database: DatabaseService,
    private readonly collections: CodCollectionService,
  ) {}

  handles(eventType: string): boolean {
    return HANDLED_EVENTS.has(eventType);
  }

  async handle(event: ConsumedEvent): Promise<void> {
    if (event.eventType !== "cod.collected") {
      return;
    }

    const shipmentId = payloadUuid(event.payload["shipmentId"]);
    const driverId = payloadUuid(event.payload["driverId"]);
    const currency = payloadString(event.payload["currency"]);
    const amountMinor = payloadBigint(event.payload["amountMinor"]);
    if (
      shipmentId === null ||
      driverId === null ||
      currency === null ||
      amountMinor === null ||
      amountMinor <= 0n
    ) {
      // A producer bug, not a benign miss: cash that names no parcel could never
      // be handed over or paid out. Fail loudly so it retries and dead-letters.
      throw new BusinessRuleError(
        "COD_EVENT_MALFORMED",
        `cod.collected ${event.eventId} is missing shipmentId/driverId/currency/amountMinor`,
      );
    }

    await this.database.withTenant(async (tx) => {
      // False means already recorded (a redelivery, or a handover got here first).
      await this.collections.record(tx, {
        tenantId: event.tenantId,
        shipmentId,
        driverId,
        merchantId: payloadUuid(event.payload["merchantId"]),
        amountMinor,
        currency,
        collectedAt: event.occurredAt,
        sourceEventId: event.eventId,
      });
    }, asTenantId(event.tenantId));
  }
}
