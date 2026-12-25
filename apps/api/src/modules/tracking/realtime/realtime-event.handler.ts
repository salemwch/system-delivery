import { Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";

import { DatabaseService, asTenantId } from "../../../shared/database/index.js";
import { payloadUuid } from "../../platform/index.js";
import type { ConsumedEvent, EventHandler } from "../../platform/index.js";
import { RealtimePublisher } from "./realtime.publisher.js";

/** The consumer group this handler owns: stable, durable state in Valkey. */
const CONSUMER_GROUP = "realtime";

/** Facts about a parcel that do not start with `shipment.`. */
const PARCEL_EVENTS: ReadonlySet<string> = new Set(["delivery.failed", "delivery.attempted"]);

/**
 * Tells the dispatchers watching the board that something moved (docs/05 §10).
 *
 * The parcel's PRESENT status is sent, not the one the event carries: events
 * arrive late and out of order, and a board that shows "at the hub" after
 * "delivered" is worse than one a second behind.
 */
@Injectable()
export class RealtimeEventHandler implements EventHandler {
  readonly consumerGroup = CONSUMER_GROUP;

  constructor(
    private readonly database: DatabaseService,
    private readonly publisher: RealtimePublisher,
  ) {}

  handles(eventType: string): boolean {
    return (
      eventType.startsWith("shipment.") ||
      PARCEL_EVENTS.has(eventType) ||
      eventType === "manifest.discrepancy_raised"
    );
  }

  async handle(event: ConsumedEvent): Promise<void> {
    const id = payloadUuid(event.aggregateId);
    if (id === null) {
      return;
    }
    if (event.eventType === "manifest.discrepancy_raised") {
      this.publisher.publishEvent(event.tenantId, {
        op: "alert",
        severity: "warning",
        code: "MANIFEST_DISCREPANCY",
        manifestId: id,
      });
      return;
    }

    const [shipment] = await this.database.withTenant(
      (tx) =>
        tx.execute<{ status: string; tracking_number: string }>(
          sql`select status, tracking_number from shipments where id = ${id}`,
        ),
      asTenantId(event.tenantId),
    );
    if (shipment !== undefined) {
      this.publisher.publishEvent(event.tenantId, {
        op: "shipment_updated",
        shipment: { id, trackingNumber: shipment.tracking_number, status: shipment.status },
      });
    }
  }
}
