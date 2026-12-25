import { randomUUID } from "node:crypto";

import { ShipmentService } from "../src/modules/shipment/index.js";
import { TenantContext, asTenantId } from "../src/shared/database/tenant-context.js";
import type { TestApp } from "./app.harness.js";

/** A parcel collected from its merchant, in this driver's hands, at the recipient's door. */
export async function parcelAtTheDoor(
  app: TestApp,
  parcel: {
    readonly tenantId: string;
    readonly merchantId: string;
    readonly driverId: string;
    readonly codAmountMinor?: number;
    readonly externalReference?: string;
  },
): Promise<string> {
  const { tenantId, merchantId, driverId, codAmountMinor = 0, externalReference } = parcel;
  const shipments = app.nest.get(ShipmentService, { strict: false });
  const ctx = { actor: { actorType: "DISPATCHER" as const, actorId: randomUUID() } };
  return TenantContext.run({ tenantId: asTenantId(tenantId), actorType: "system" }, async () => {
    const { id } = await shipments.create(
      {
        idempotencyKey: randomUUID(),
        merchantId,
        ...(externalReference === undefined ? {} : { externalReference }),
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
