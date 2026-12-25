import { randomUUID } from "node:crypto";

import { notFound } from "next/navigation";

import { ActionForm } from "@/components/action-form";
import type { FormInput } from "@/components/action-form";
import { BackLink, PageHeader, Panel, Tabs } from "@/components/ui";
import { translate } from "@/lib/copy";
import { openManifest } from "@/lib/custody-actions";
import { CUSTODY } from "@/lib/custody-copy";
import { toLocale } from "@/lib/i18n";
import { optionsOf } from "@/lib/labels";
import { P } from "@/lib/permissions";
import { fetchDriverChoices, fetchHubChoices, fetchVehicleChoices } from "@/lib/queries";
import { hasPermission, requireSession, worksAt } from "@/lib/session";

const HINTS = {
  LINEHAUL: "LINEHAUL_HINT",
  DISPATCH: "DISPATCH_HINT",
  RETURN: "RETURN_HINT",
  TRANSFER: "TRANSFER_HINT",
} as const;

type Kind = keyof typeof HINTS;

const isKind = (value: string | undefined): value is Kind => value !== undefined && value in HINTS;

/** Each kind of handover asks only for the two ends it has. */
export default async function NewManifestPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ type?: string }>;
}) {
  const { locale: raw } = await params;
  const locale = toLocale(raw);
  const t = translate(CUSTODY, locale);
  const session = await requireSession(locale);
  if (!hasPermission(session, P.MANIFEST_SEAL)) {
    notFound();
  }
  const { type: asked } = await searchParams;
  const type = isKind(asked) ? asked : "LINEHAUL";
  const [hubs, drivers, vehicles] = await Promise.all([
    fetchHubChoices(),
    fetchDriverChoices(),
    fetchVehicleChoices(),
  ]);
  const mine = hubs.filter((hub) => worksAt(session, hub.value));
  const base = `/${locale}/custody`;

  const hub = (name: "fromHubId" | "toHubId", options: typeof hubs): FormInput => ({
    name,
    label: name === "fromHubId" ? t.from : t.to,
    kind: "select",
    required: true,
    options,
    ...(options.length === 1 ? {} : { emptyLabel: t.chooseHub }),
  });
  const driver = (name: "fromDriverId" | "toDriverId"): FormInput => ({
    name,
    label: name === "fromDriverId" ? t.from : t.to,
    kind: "select",
    required: true,
    options: drivers,
    emptyLabel: t.chooseDriver,
  });
  const vehicle: FormInput = {
    name: "vehicleId",
    label: t.vehicle,
    kind: "select",
    options: vehicles,
    emptyLabel: t.unknownYet,
  };
  const inputs: Readonly<Record<Kind, readonly FormInput[]>> = {
    LINEHAUL: [hub("fromHubId", mine), hub("toHubId", hubs), vehicle],
    DISPATCH: [hub("fromHubId", mine), driver("toDriverId"), vehicle],
    RETURN: [driver("fromDriverId"), hub("toHubId", mine)],
    TRANSFER: [
      hub("fromHubId", mine),
      { ...hub("toHubId", hubs), required: false, emptyLabel: t.noDestination },
      vehicle,
    ],
  };

  return (
    <div className="max-w-3xl space-y-4">
      <BackLink href={base} label={t.back} />
      <PageHeader title={t.create} />
      <Tabs
        tabs={optionsOf("manifestType", locale).map((option) => ({
          label: option.label,
          href: `${base}/new?type=${option.value}`,
          active: option.value === type,
        }))}
      />
      <Panel title={t[HINTS[type]]}>
        <ActionForm
          key={type}
          action={openManifest}
          locale={locale}
          submit={t.createSubmit}
          columns={2}
          hidden={{ type, requestKey: randomUUID() }}
          inputs={inputs[type]}
        />
      </Panel>
    </div>
  );
}
