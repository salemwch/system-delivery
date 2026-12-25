import type { Shipment } from "../../shipment/index.js";

/**
 * Whether the parcel is already booked in at this hub.
 *
 * One in transit still counts as its sending hub's until somebody receives it,
 * so a lorry that turns back has to be scanned in like any other.
 */
export function isBookedInAt(shipment: Shipment, hubId: string): boolean {
  return (
    shipment.status !== "IN_TRANSIT" &&
    shipment.currentCustodyType === "HUB" &&
    shipment.currentCustodyId === hubId
  );
}
