import { translate } from "./copy";
import { FLEET } from "./fleet-copy";
import type { DriverDetail, VehicleDetail } from "./fleet-queries";
import type { Locale } from "./i18n";
import { optionsOf } from "./labels";
import type { Choice } from "./queries";
import type { FormInput } from "@/components/action-form";

/** The same questions, whether a driver is being added or edited. */
export function driverInputs(
  locale: Locale,
  choices: { readonly hubs: readonly Choice[]; readonly vehicles: readonly Choice[] },
  driver?: DriverDetail,
): readonly FormInput[] {
  const t = translate(FLEET, locale);
  return [
    {
      name: "fullName",
      label: t.name,
      required: true,
      maxLength: 200,
      defaultValue: driver?.fullName,
    },
    ...(driver === undefined
      ? [
          {
            name: "employeeCode",
            label: t.employeeCode,
            kind: "code",
            required: true,
            maxLength: 50,
          } as const,
        ]
      : []),
    {
      name: "phone",
      label: t.phone,
      kind: "tel",
      required: true,
      hint: driver === undefined ? t.phoneHint : t.phoneChange,
      defaultValue: driver?.phone,
    },
    {
      name: "employmentType",
      label: t.employment,
      kind: "select",
      required: true,
      options: optionsOf("employment", locale),
      defaultValue: driver?.employmentType,
    },
    {
      name: "locale",
      label: t.language,
      kind: "select",
      options: optionsOf("language", locale),
      defaultValue: driver?.locale ?? "ar",
    },
    {
      name: "homeHubId",
      label: t.homeHub,
      kind: "select",
      options: choices.hubs,
      emptyLabel: t.noHub,
      defaultValue: driver?.homeHubId ?? undefined,
    },
    {
      name: "defaultVehicleId",
      label: t.usualVehicle,
      kind: "select",
      options: choices.vehicles,
      emptyLabel: t.noVehicle,
      defaultValue: driver?.defaultVehicleId ?? undefined,
    },
    {
      name: "licenceExpiryAt",
      label: t.licenceExpiry,
      kind: "date",
      defaultValue: driver?.licenceExpiryAt ?? undefined,
    },
    {
      name: "licenceNumber",
      label: t.licenceNumber,
      kind: "code",
      maxLength: 64,
      hint: driver?.hasLicence === true ? t.keepHint : t.secretHint,
    },
    {
      name: "nationalId",
      label: t.nationalId,
      kind: "code",
      maxLength: 64,
      hint: driver?.hasNationalId === true ? t.keepHint : t.secretHint,
    },
  ];
}

export function vehicleInputs(
  locale: Locale,
  hubs: readonly Choice[],
  vehicle?: VehicleDetail,
): readonly FormInput[] {
  const t = translate(FLEET, locale);
  const number = (value: number | null | undefined) =>
    value === null || value === undefined ? undefined : String(value);
  return [
    ...(vehicle === undefined
      ? ([
          {
            name: "plateNumber",
            label: t.plate,
            kind: "code",
            required: true,
            maxLength: 32,
            hint: t.plateHint,
          },
          {
            name: "type",
            label: t.type,
            kind: "select",
            required: true,
            options: optionsOf("vehicleType", locale),
          },
        ] as const)
      : []),
    { name: "make", label: t.make, maxLength: 100, defaultValue: vehicle?.make ?? undefined },
    { name: "model", label: t.model, maxLength: 100, defaultValue: vehicle?.model ?? undefined },
    {
      name: "year",
      label: t.year,
      kind: "number",
      min: 1950,
      max: 2100,
      defaultValue: number(vehicle?.year),
    },
    {
      name: "homeHubId",
      label: t.homeHub,
      kind: "select",
      options: hubs,
      emptyLabel: t.noHub,
      defaultValue: vehicle?.homeHubId ?? undefined,
    },
    {
      name: "capacityKg",
      label: t.capacityKg,
      kind: "number",
      min: 0,
      defaultValue: vehicle === undefined ? "0" : number(vehicle.capacityWeightGrams / 1000),
      step: "any",
    },
    {
      name: "capacityLitres",
      label: t.capacityLitres,
      kind: "number",
      min: 0,
      hint: t.litresHint,
      defaultValue: vehicle === undefined ? "0" : number(vehicle.capacityVolumeCm3 / 1000),
      step: "any",
    },
    {
      name: "capacityParcels",
      label: t.capacityParcels,
      kind: "number",
      min: 0,
      defaultValue: vehicle === undefined ? "0" : number(vehicle.capacityParcels),
    },
    {
      name: "insuranceExpiryAt",
      label: t.insurance,
      kind: "date",
      defaultValue: vehicle?.insuranceExpiryAt ?? undefined,
    },
    {
      name: "inspectionExpiryAt",
      label: t.inspection,
      kind: "date",
      defaultValue: vehicle?.inspectionExpiryAt ?? undefined,
    },
  ];
}
