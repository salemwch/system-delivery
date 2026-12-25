"use server";

import { redirect } from "next/navigation";
import { z } from "zod";

import { apiFetch } from "./api";
import { pick, pickOrClear } from "./form-data";
import type { FormState } from "./form-state";
import { toLocale } from "./i18n";
import { parsePosition } from "./position";
import { invalid, runCommand } from "./run-command";
import { requiredText } from "./schemas";

const type = z.enum(["SORTING_CENTER", "DISTRIBUTION_CENTER", "PICKUP_POINT"], "required");

export async function createHub(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({
      requestKey: z.uuid(),
      name: requiredText(200),
      code: requiredText(50).transform((code) => code.toUpperCase()),
      type,
      address: requiredText(500),
      city: requiredText(200),
      position: requiredText(2000)
        .transform(parsePosition)
        .refine((position) => position !== null, "POSITION_UNREADABLE"),
      timezone: requiredText(100),
      parentHubId: z.uuid().optional(),
    })
    .safeParse(
      pick(
        formData,
        "requestKey",
        "name",
        "code",
        "type",
        "address",
        "city",
        "position",
        "timezone",
        "parentHubId",
      ),
    );
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { requestKey, address, city, position, ...hub } = parsed.data;
  return runCommand(locale, async () => {
    const created = await apiFetch<{ id: string }>("/v1/hubs", {
      method: "POST",
      idempotencyKey: requestKey,
      body: {
        ...hub,
        address: {
          rawInput: `${address}, ${city}`,
          line1: address,
          city,
          countryCode: "TN",
          coordinates: position,
        },
      },
    });
    redirect(`/${toLocale(locale)}/network/${created.id}`);
  });
}

export async function updateHub(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({
      hubId: z.uuid(),
      name: requiredText(200),
      type,
      timezone: requiredText(100),
      parentHubId: z.uuid().nullable(),
    })
    .safeParse({
      ...pick(formData, "hubId", "name", "type", "timezone"),
      ...pickOrClear(formData, "parentHubId"),
    });
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { hubId, ...body } = parsed.data;
  return runCommand(locale, () => apiFetch(`/v1/hubs/${hubId}`, { method: "PATCH", body }));
}

export async function changeHubStatus(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({ hubId: z.uuid(), to: z.enum(["activate", "deactivate"]) })
    .safeParse(pick(formData, "hubId", "to"));
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { hubId, to } = parsed.data;
  return runCommand(locale, () => apiFetch(`/v1/hubs/${hubId}/${to}`, { method: "POST" }));
}
