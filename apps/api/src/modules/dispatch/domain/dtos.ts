import { z } from "zod";

import { queryFlag } from "../../../shared/http/index.js";

/**
 * Validated input contracts for the dispatch module (docs/05-api-contracts.md §4).
 *
 * Strict object schemas; unknown keys rejected. The authenticated actor is never
 * taken from the body — it arrives in the command context, exactly as in the
 * shipment module dispatch composes.
 */

const nonEmpty = (label: string) => z.string().trim().min(1, `${label} is required`);

const isoDate = z.iso.date("must be an ISO date, YYYY-MM-DD");

export const createRouteSchema = z.strictObject({
  plannedDate: isoDate,
  driverId: z.uuid().optional(),
  vehicleId: z.uuid().optional(),
  startHubId: z.uuid().optional(),
  endHubId: z.uuid().optional(),
  plannedStartAt: z.coerce.date().optional(),
});
export type CreateRouteInput = z.infer<typeof createRouteSchema>;

/** `null` clears a choice; an absent key leaves it. */
export const updateRouteSchema = z
  .strictObject({
    driverId: z.uuid().nullable().optional(),
    vehicleId: z.uuid().nullable().optional(),
    startHubId: z.uuid().nullable().optional(),
    endHubId: z.uuid().nullable().optional(),
    plannedStartAt: z.coerce.date().nullable().optional(),
  })
  .refine((dto) => Object.keys(dto).length > 0, "nothing to change");

export const reorderStopsSchema = z.strictObject({
  /** Every stop of the route, in the order to drive them. */
  stopIds: z.array(z.uuid()).min(1),
});

export const skipStopSchema = z.strictObject({ reason: nonEmpty("reason").max(500) });

export const addStopsSchema = z.strictObject({
  /** Shipment legs to plan onto this route. Legs sharing a target merge into one stop. */
  legIds: z.array(z.uuid()).min(1, "at least one legId is required"),
});
export type AddStopsInput = z.infer<typeof addStopsSchema>;

export const removeStopsSchema = z.strictObject({
  stopIds: z.array(z.uuid()).min(1, "at least one stopId is required"),
});
export type RemoveStopsInput = z.infer<typeof removeStopsSchema>;

export const cancelRouteSchema = z.strictObject({
  reason: nonEmpty("reason").max(500),
});
export type CancelRouteInput = z.infer<typeof cancelRouteSchema>;

export const listRoutesSchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(200).optional(),
  cursor: z.uuid().optional(),
  status: z
    .enum(["DRAFT", "OPTIMIZING", "PUBLISHED", "IN_PROGRESS", "COMPLETED", "CANCELLED"])
    .optional(),
  driverId: z.uuid().optional(),
  plannedDate: isoDate.optional(),
});
export type ListRoutesInput = z.infer<typeof listRoutesSchema>;

const legStages = ["READY", "NOT_COLLECTED", "IN_TRANSIT"] as const;

export const workQueueSchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(200).optional(),
  cursor: z.string().min(1).max(200).optional(),
  /** READY is what a driver could take today. Every stage when absent. */
  stage: z.enum(legStages).optional(),
  /** The parcels held at one hub. */
  hubId: z.uuid().optional(),
  city: z.string().trim().min(1).max(100).optional(),
  /** Only the addresses somebody has to look at first. */
  needsReview: queryFlag.optional(),
  /** Tracking number, name or phone. */
  q: z.string().trim().min(2).max(100).optional(),
});
export type WorkQueueInput = z.infer<typeof workQueueSchema>;

export const dispatchMapSchema = z.strictObject({ plannedDate: isoDate });

export const suggestRoutesSchema = z.strictObject({
  legIds: z.array(z.uuid()).min(1).max(200),
  plannedDate: isoDate,
});

export const listExceptionsSchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).optional(),
  cursor: z.uuid().optional(),
  status: z.enum(["OPEN", "RESOLVED"]).optional(),
});

export const resolveExceptionSchema = z.strictObject({
  resolution: nonEmpty("resolution").max(1000),
});

export const suggestDriversSchema = z.strictObject({
  legId: z.uuid(),
  at: z.coerce.date().optional(),
  limit: z.number().int().min(1).max(50).optional(),
});
export type SuggestDriversInput = z.infer<typeof suggestDriversSchema>;
