import { z } from "zod";

import type { Money } from "./money";
import type { ParcelView } from "./manifest";

/**
 * The driver's own cash as the ledger has it (`GET /v1/finance/me/cash`).
 *
 * The server's figure, never one worked out from today's routes: cash from
 * yesterday, a shortage carried over and a handover made on another phone are all
 * in the ledger and none of them are on today's routes.
 */
const minor = z.string().regex(/^-?\d+$/u);
export const myCashSchema = z
  .object({
    driverId: z.uuid(),
    /** What the hub will expect: collected and not declared yet. Never negative. */
    toHandOver: z
      .object({ amountMinor: minor, currency: z.string(), currencyExponent: z.number().int() })
      .loose(),
    pendingMinor: minor,
    /** A past difference: positive is a shortage still owed, negative a surplus. */
    carriedMinor: minor,
    unremittedCollections: z.array(
      z
        .object({
          shipmentId: z.uuid(),
          trackingNumber: z.string().nullable(),
          amountMinor: minor,
          collectedAt: z.string(),
        })
        .loose(),
    ),
    unremittedCount: z.number().int(),
    remittanceOverdue: z.boolean(),
    /** Newest first. */
    handovers: z.array(
      z
        .object({
          id: z.uuid(),
          code: z.string(),
          status: z.string(),
          expectedAmountMinor: minor,
          declaredAmountMinor: minor,
          countedAmountMinor: minor.nullable(),
          submittedAt: z.string(),
        })
        .loose(),
    ),
    /** Where it can be handed over, the driver's own hub first. */
    hubs: z.array(z.object({ id: z.uuid(), name: z.string() }).loose()),
  })
  .loose();
export type MyCash = z.infer<typeof myCashSchema>;

/** COD deliveries recorded on this phone that the server does not know about yet. */
export function unsentCash(parcels: readonly ParcelView[]): readonly ParcelView[] {
  return parcels.filter((parcel) => parcel.unsent);
}

/**
 * What is in the driver's pocket: the server's figure plus what this phone has
 * collected and not sent. `null` until the server has answered once.
 */
export function inPocket(cash: MyCash | null, unsent: readonly ParcelView[]): Money | null {
  if (cash === null) {
    return null;
  }
  const { amountMinor, currency, currencyExponent } = cash.toHandOver;
  const total = unsent
    .map((parcel) => parcel.shipment.cod)
    .filter((cod) => cod.currency === currency)
    .reduce((sum, cod) => sum + BigInt(cod.amountMinor), BigInt(amountMinor));
  return { amountMinor: total.toString(), currency, currencyExponent };
}

/** Where the hub's count of a handover stands, for the driver's list. */
export type HandoverState = "WAITING" | "EXACT" | "DIFFERENT" | "DISPUTED";

export function handoverState(handover: MyCash["handovers"][number]): HandoverState {
  if (handover.status === "SUBMITTED") return "WAITING";
  if (handover.status === "DISPUTED") return "DISPUTED";
  return handover.countedAmountMinor === handover.expectedAmountMinor ? "EXACT" : "DIFFERENT";
}
