"use server";

import { randomUUID } from "node:crypto";

import { refresh } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";
import { z } from "zod";

import { ApiError, apiFetch, ensureSession } from "./api";
import { timezone } from "./config";
import { inLocale } from "./copy";
import { DISPATCH } from "./dispatch-copy";
import type { RouteSuggestion } from "./dispatch-queries";
import { optional, pick, text } from "./form-data";
import type { FormState } from "./form-state";
import { toLocale } from "./i18n";
import { parsePosition } from "./position";
import { invalid, runCommand } from "./run-command";
import { day, requiredText } from "./schemas";
import { zonedToUtcIso } from "./zoned-time";

/**
 * The commands behind the dispatcher's screens.
 *
 * None of them checks whether a route may change or a parcel may be planned: the
 * API decides, from what is true when the command arrives, and its refusal comes
 * back in words (`error-messages.ts`).
 */

const NEW_ROUTE = "new";
const idList = z
  .string("required")
  .transform((value) => value.split(","))
  .pipe(z.array(z.uuid()).min(1));
const time = z.string().regex(/^\d{2}:\d{2}$/u, "format");

/**
 * Redraws the board with what is true now. An action rather than a render,
 * because only an action can renew the session: a board left open all morning
 * would otherwise throw away a half-filled form when its token expired.
 */
export async function refreshBoard(): Promise<void> {
  await ensureSession();
  refresh();
}

/** Puts the chosen parcels on a draft, or on a new route, and opens it. */
export async function planParcels(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({
      legIds: idList,
      target: z.union([z.literal(NEW_ROUTE), z.uuid()], "required"),
      plannedDate: day,
      driverId: z.uuid().optional(),
      vehicleId: z.uuid().optional(),
      startHubId: z.uuid().optional(),
      startsAt: time.optional(),
    })
    .safeParse(
      pick(
        formData,
        "legIds",
        "target",
        "plannedDate",
        "driverId",
        "vehicleId",
        "startHubId",
        "startsAt",
      ),
    );
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { legIds, target, startsAt, ...route } = parsed.data;
  return runCommand(locale, async () => {
    if (target !== NEW_ROUTE) {
      await apiFetch(`/v1/routes/${target}/stops`, { method: "POST", body: { legIds } });
      redirect(`/${toLocale(locale)}/dispatch/${target}`);
    }
    const created = await apiFetch<{ id: string }>("/v1/routes", {
      method: "POST",
      body: { ...route, ...startOf(route.plannedDate, startsAt) },
    });
    try {
      await apiFetch(`/v1/routes/${created.id}/stops`, { method: "POST", body: { legIds } });
    } catch (error) {
      // Refused parcels must not leave an empty route behind on the board.
      await apiFetch(`/v1/routes/${created.id}/cancel`, {
        method: "POST",
        body: { reason: inLocale(DISPATCH.planRefused, toLocale(locale)) },
      });
      throw error;
    }
    redirect(`/${toLocale(locale)}/dispatch/${created.id}`);
  });
}

function startOf(plannedDate: string, startsAt: string | undefined): { plannedStartAt?: string } {
  const at =
    startsAt === undefined ? null : zonedToUtcIso(`${plannedDate}T${startsAt}`, timezone());
  return at === null ? {} : { plannedStartAt: at };
}

/** Which of the day's drafts these parcels would suit, or the code of the refusal. */
export async function suggestRoutes(
  legIds: readonly string[],
  plannedDate: string,
): Promise<{ readonly routes: readonly RouteSuggestion[] } | { readonly error: string }> {
  const parsed = z
    .object({ legIds: z.array(z.uuid()).min(1), plannedDate: day })
    .safeParse({ legIds, plannedDate });
  if (!parsed.success) {
    return { error: "validation" };
  }
  try {
    const result = await apiFetch<{ data: readonly RouteSuggestion[] }>(
      "/v1/dispatch/suggest-routes",
      { method: "POST", body: parsed.data },
    );
    return { routes: result.data };
  } catch (error) {
    unstable_rethrow(error);
    if (error instanceof ApiError) {
      return { error: error.code };
    }
    throw error;
  }
}

/** Who drives, with what, from where and when. Drafts only. */
export async function updateRoute(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({ routeId: z.uuid(), plannedDate: day, startsAt: time.optional() })
    .safeParse(pick(formData, "routeId", "plannedDate", "startsAt"));
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { routeId, plannedDate, startsAt } = parsed.data;
  // A choice set back to "none" is cleared, not left as it was.
  const chosen = (field: string) => optional(formData, field) ?? null;
  return runCommand(locale, () =>
    apiFetch(`/v1/routes/${routeId}`, {
      method: "PATCH",
      body: {
        driverId: chosen("driverId"),
        vehicleId: chosen("vehicleId"),
        startHubId: chosen("startHubId"),
        plannedStartAt: startOf(plannedDate, startsAt).plannedStartAt ?? null,
      },
    }),
  );
}

/** A command that names a route and nothing else. */
async function routeCommand(
  locale: string,
  formData: FormData,
  command: "optimize" | "publish" | "start" | "complete",
): Promise<FormState> {
  const parsed = z.object({ routeId: z.uuid() }).safeParse(pick(formData, "routeId"));
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  return runCommand(locale, () =>
    apiFetch(`/v1/routes/${parsed.data.routeId}/${command}`, { method: "POST", timeoutMs: 60_000 }),
  );
}

export async function optimizeRoute(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return routeCommand(locale, formData, "optimize");
}

export async function publishRoute(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return routeCommand(locale, formData, "publish");
}

export async function startRoute(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return routeCommand(locale, formData, "start");
}

export async function completeRoute(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return routeCommand(locale, formData, "complete");
}

export async function cancelRoute(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({ routeId: z.uuid(), reason: requiredText(500) })
    .safeParse(pick(formData, "routeId", "reason"));
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { routeId, reason } = parsed.data;
  return runCommand(locale, () =>
    apiFetch(`/v1/routes/${routeId}/cancel`, { method: "POST", body: { reason } }),
  );
}

/** The dispatcher's own order: every stop, as arranged on screen. */
export async function reorderStops(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({ routeId: z.uuid(), stopIds: idList })
    .safeParse(pick(formData, "routeId", "stopIds"));
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { routeId, stopIds } = parsed.data;
  return runCommand(locale, () =>
    apiFetch(`/v1/routes/${routeId}/stops/order`, { method: "POST", body: { stopIds } }),
  );
}

export async function removeStop(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({ routeId: z.uuid(), stopId: z.uuid() })
    .safeParse(pick(formData, "routeId", "stopId"));
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { routeId, stopId } = parsed.data;
  return runCommand(locale, () =>
    apiFetch(`/v1/routes/${routeId}/stops/remove`, { method: "POST", body: { stopIds: [stopId] } }),
  );
}

export async function skipStop(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({ routeId: z.uuid(), stopId: z.uuid(), reason: requiredText(500) })
    .safeParse(pick(formData, "routeId", "stopId", "reason"));
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { routeId, stopId, reason } = parsed.data;
  return runCommand(locale, () =>
    apiFetch(`/v1/routes/${routeId}/stops/${stopId}/skip`, { method: "POST", body: { reason } }),
  );
}

export async function resolveException(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({ exceptionId: z.uuid(), resolution: requiredText(1000) })
    .safeParse(pick(formData, "exceptionId", "resolution"));
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { exceptionId, resolution } = parsed.data;
  return runCommand(locale, () =>
    apiFetch(`/v1/dispatch/exceptions/${exceptionId}/resolve`, {
      method: "POST",
      body: { resolution },
    }),
  );
}

/** Puts an address on the map. A move past 2 km from a trusted pin waits for a second person. */
export async function placeAddress(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({ addressId: z.uuid(), accessNotes: z.string().max(1000).optional() })
    .safeParse(pick(formData, "addressId", "accessNotes"));
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const typed = text(formData, "position");
  const coordinates = parsePosition(typed);
  if (coordinates === null) {
    return {
      error: "validation",
      fieldErrors: { position: typed.trim() === "" ? "required" : "POSITION_UNREADABLE" },
    };
  }
  const { addressId, ...notes } = parsed.data;
  let held = false;
  const result = await runCommand(locale, async () => {
    const correction = await apiFetch<{ status: string }>(
      `/v1/addresses/${addressId}/corrections`,
      {
        method: "POST",
        body: {
          idempotencyKey: randomUUID(),
          coordinates,
          occurredAt: new Date().toISOString(),
          ...notes,
        },
      },
    );
    held = correction.status === "PENDING_REVIEW";
  });
  return held ? { ...result, notice: inLocale(DISPATCH.pinHeld, toLocale(locale)) } : result;
}
