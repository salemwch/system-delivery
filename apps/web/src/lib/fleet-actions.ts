"use server";

import { redirect } from "next/navigation";
import { z } from "zod";

import { apiFetch } from "./api";
import { pick, pickOrClear } from "./form-data";
import type { FormState } from "./form-state";
import { LOCALES, toLocale } from "./i18n";
import { invalid, runCommand } from "./run-command";
import { day, phoneNumber, requiredText, wholeNumber } from "./schemas";

const driverFields = {
  fullName: requiredText(200),
  phone: phoneNumber,
  employmentType: z.enum(["EMPLOYEE", "CONTRACTOR"], "required"),
  locale: z.enum(LOCALES),
  nationalId: requiredText(64).optional(),
  licenceNumber: requiredText(64).optional(),
};
const newDriver = z.object({
  ...driverFields,
  requestKey: z.uuid(),
  employeeCode: requiredText(50),
  licenceExpiryAt: day.optional(),
  homeHubId: z.uuid().optional(),
  defaultVehicleId: z.uuid().optional(),
});
const editedDriver = z.object({
  ...driverFields,
  driverId: z.uuid(),
  licenceExpiryAt: day.nullable(),
  homeHubId: z.uuid().nullable(),
  defaultVehicleId: z.uuid().nullable(),
});

const PERSON = ["fullName", "phone", "employmentType", "locale", "nationalId", "licenceNumber"];
const ATTACHED = ["licenceExpiryAt", "homeHubId", "defaultVehicleId"];

export async function createDriver(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = newDriver.safeParse(
    pick(formData, "requestKey", "employeeCode", ...PERSON, ...ATTACHED),
  );
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { requestKey, ...body } = parsed.data;
  return runCommand(locale, async () => {
    const created = await apiFetch<{ id: string }>("/v1/drivers", {
      method: "POST",
      idempotencyKey: requestKey,
      body,
    });
    redirect(`/${toLocale(locale)}/fleet/drivers/${created.id}`);
  });
}

export async function updateDriver(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = editedDriver.safeParse({
    ...pick(formData, "driverId", ...PERSON),
    ...pickOrClear(formData, ...ATTACHED),
  });
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { driverId, ...body } = parsed.data;
  return runCommand(locale, () => apiFetch(`/v1/drivers/${driverId}`, { method: "PATCH", body }));
}

export async function changeDriverStatus(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({ driverId: z.uuid(), to: z.enum(["activate", "suspend", "deactivate"]) })
    .safeParse(pick(formData, "driverId", "to"));
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { driverId, to } = parsed.data;
  return runCommand(locale, () => apiFetch(`/v1/drivers/${driverId}/${to}`, { method: "POST" }));
}

const measure = (max: number) =>
  z.coerce.number({ error: "format" }).min(0, "format").max(max, "format");

const load = {
  capacityKg: measure(100_000).optional(),
  capacityLitres: measure(200_000).optional(),
  capacityParcels: wholeNumber(100_000).optional(),
};
const newVehicle = z.object({
  ...load,
  requestKey: z.uuid(),
  plateNumber: requiredText(32).transform((plate) => plate.toUpperCase()),
  type: z.enum(["MOTORCYCLE", "CAR", "VAN", "TRUCK"], "required"),
  make: requiredText(100).optional(),
  model: requiredText(100).optional(),
  year: wholeNumber(2100).optional(),
  homeHubId: z.uuid().optional(),
  insuranceExpiryAt: day.optional(),
  inspectionExpiryAt: day.optional(),
});
const editedVehicle = z.object({
  ...load,
  vehicleId: z.uuid(),
  make: requiredText(100).nullable(),
  model: requiredText(100).nullable(),
  year: z.null().or(wholeNumber(2100)),
  homeHubId: z.uuid().nullable(),
  insuranceExpiryAt: day.nullable(),
  inspectionExpiryAt: day.nullable(),
});

const LOAD = ["capacityKg", "capacityLitres", "capacityParcels"];
const ABOUT = ["make", "model", "year", "homeHubId", "insuranceExpiryAt", "inspectionExpiryAt"];

/** The API keeps grams and cm³, so that a load adds up without rounding. */
function inBaseUnits(input: {
  readonly capacityKg?: number | undefined;
  readonly capacityLitres?: number | undefined;
  readonly capacityParcels?: number | undefined;
}): Record<string, number> {
  return {
    capacityWeightGrams: Math.round((input.capacityKg ?? 0) * 1000),
    capacityVolumeCm3: Math.round((input.capacityLitres ?? 0) * 1000),
    capacityParcels: input.capacityParcels ?? 0,
  };
}

export async function createVehicle(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = newVehicle.safeParse(
    pick(formData, "requestKey", "plateNumber", "type", ...LOAD, ...ABOUT),
  );
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { requestKey, capacityKg, capacityLitres, capacityParcels, ...rest } = parsed.data;
  return runCommand(locale, async () => {
    const created = await apiFetch<{ id: string }>("/v1/vehicles", {
      method: "POST",
      idempotencyKey: requestKey,
      body: { ...rest, ...inBaseUnits({ capacityKg, capacityLitres, capacityParcels }) },
    });
    redirect(`/${toLocale(locale)}/fleet/vehicles/${created.id}`);
  });
}

export async function updateVehicle(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = editedVehicle.safeParse({
    ...pick(formData, "vehicleId", ...LOAD),
    ...pickOrClear(formData, ...ABOUT),
  });
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { vehicleId, capacityKg, capacityLitres, capacityParcels, ...rest } = parsed.data;
  return runCommand(locale, () =>
    apiFetch(`/v1/vehicles/${vehicleId}`, {
      method: "PATCH",
      body: { ...rest, ...inBaseUnits({ capacityKg, capacityLitres, capacityParcels }) },
    }),
  );
}

export async function changeVehicleStatus(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({ vehicleId: z.uuid(), status: z.enum(["ACTIVE", "MAINTENANCE", "INACTIVE"]) })
    .safeParse(pick(formData, "vehicleId", "status"));
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { vehicleId, status } = parsed.data;
  return runCommand(locale, () =>
    apiFetch(`/v1/vehicles/${vehicleId}/status`, { method: "POST", body: { status } }),
  );
}
