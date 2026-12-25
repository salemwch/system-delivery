import { Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";

import { AUTO_DISPATCH_CONFIDENCE_FLOOR } from "../../directory/index.js";
import { payloadDate, payloadString, payloadUuid } from "../../platform/index.js";
import type { ConsumedEvent, EventHandler } from "../../platform/index.js";
import { DatabaseService, TenantContext, asTenantId } from "../../../shared/database/index.js";
import { BusinessRuleError } from "../../../shared/errors/index.js";
import { DispatchExceptionService } from "./exception.service.js";
import { RouteStopService } from "./route-stop.service.js";
import { RouteService } from "./route.service.js";

/** The consumer group this handler owns — stable, durable state in Valkey. */
const CONSUMER_GROUP = "dispatch";

/** Proof captured further than this from the address is looked at (docs/03 P8). */
const POD_REVIEW_DISTANCE_M = 150;

/** What each fact means for the routes, given the row it is about. */
type Reaction = (event: ConsumedEvent, id: string) => Promise<void>;

/**
 * Keeps the routes true to what happened to their parcels.
 *
 * A delivery, a cancellation or a hub scan is recorded by whoever saw it: the
 * driver's phone, the counter, the dispatcher. The routes used to learn of it
 * only when it came through the driver's sync, so a stop settled any other way
 * stayed open and its route could never be completed.
 *
 * Every reaction reads the present state and is safe to repeat: events arrive
 * late, twice, and after the thing they describe has moved on.
 */
@Injectable()
export class DispatchEventHandler implements EventHandler {
  readonly consumerGroup = CONSUMER_GROUP;

  private readonly reactions: ReadonlyMap<string, Reaction>;

  constructor(
    private readonly database: DatabaseService,
    private readonly routes: RouteService,
    private readonly stops: RouteStopService,
    private readonly exceptions: DispatchExceptionService,
  ) {
    const settle: Reaction = (_event, shipmentId) => this.stops.settleForShipment(shipmentId);
    this.reactions = new Map<string, Reaction>([
      [
        "shipment.delivered",
        async (event, shipmentId) => {
          await settle(event, shipmentId);
          await this.checkProofDistance(event, shipmentId);
        },
      ],
      ["delivery.failed", settle],
      ["shipment.returned", settle],
      ["shipment.cancelled", settle],
      ["shipment.return_initiated", settle],
      [
        "shipment.picked_up",
        (_event, shipmentId) =>
          this.routes.sendOutCollected(shipmentId, { actor: { actorType: "SYSTEM" } }),
      ],
      [
        "shipment.arrived_at_hub",
        (_event, shipmentId) => this.routes.dropReturnedToHub(shipmentId),
      ],
      [
        "shipment.arrived_at_stop",
        async (event) => {
          const stopId = payloadUuid(event.payload["routeStopId"]);
          if (stopId !== null) {
            await this.stops.markArrived(
              stopId,
              payloadDate(event.payload["occurredAt"]) ?? event.occurredAt,
            );
          }
        },
      ],
      ["address.geocode_corrected", (_event, addressId) => this.stops.followAddress(addressId)],
      ["manifest.discrepancy_raised", (event, id) => this.raiseDiscrepancy(event, id)],
    ]);
  }

  handles(eventType: string): boolean {
    return this.reactions.has(eventType);
  }

  async handle(event: ConsumedEvent): Promise<void> {
    const react = this.reactions.get(event.eventType);
    if (react === undefined) {
      return;
    }
    const id = payloadUuid(event.aggregateId);
    if (id === null) {
      throw new BusinessRuleError(
        "DISPATCH_EVENT_MALFORMED",
        `${event.eventType} ${event.eventId} does not say what it is about`,
      );
    }
    await TenantContext.run({ tenantId: asTenantId(event.tenantId), actorType: "system" }, () =>
      react(event, id),
    );
  }

  /**
   * Only against a pin somebody can trust. Measured from a guessed one, most of
   * the honest deliveries in a new district would be flagged, and nobody would
   * read the flags after the first morning.
   */
  private async checkProofDistance(event: ConsumedEvent, shipmentId: string): Promise<void> {
    const distanceM = event.payload["distanceFromDestinationM"];
    if (typeof distanceM !== "number" || distanceM <= POD_REVIEW_DISTANCE_M) {
      return;
    }
    await this.database.withTenant(async (tx) => {
      const trusted = await tx.execute(sql`
        select 1 from shipments s join addresses a on a.id = s.destination_address_id
         where s.id = ${shipmentId}
           and a.geocode_confidence >= ${AUTO_DISPATCH_CONFIDENCE_FLOOR}`);
      if (trusted.length > 0) {
        await this.exceptions.record(tx, {
          kind: "POD_FAR_FROM_ADDRESS",
          dedupeKey: `pod-distance:${shipmentId}`,
          occurredAt: event.occurredAt,
          shipmentId,
          routeId: payloadUuid(event.payload["routeId"]),
          driverId: payloadUuid(event.payload["driverId"]),
          detail: { distanceM: Math.round(distanceM) },
        });
      }
    });
  }

  private async raiseDiscrepancy(event: ConsumedEvent, manifestId: string): Promise<void> {
    await this.database.withTenant((tx) =>
      this.exceptions.record(tx, {
        kind: "MANIFEST_DISCREPANCY",
        // Per event: parcels found missing at one count and others at the next
        // are two things to deal with.
        dedupeKey: `manifest:${event.eventId}`,
        occurredAt: event.occurredAt,
        manifestId,
        detail: {
          code: payloadString(event.payload["code"]),
          discrepancyCount: event.payload["discrepancyCount"] ?? null,
        },
      }),
    );
  }
}
