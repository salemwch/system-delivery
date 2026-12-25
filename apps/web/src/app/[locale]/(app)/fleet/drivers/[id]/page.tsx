import Link from "next/link";
import { notFound } from "next/navigation";

import { ActionForm } from "@/components/action-form";
import { Expiry } from "@/components/expiry";
import { Remarks } from "@/components/remarks";
import {
  BackLink,
  Disclosure,
  Facts,
  LINK_BUTTON_CLASS,
  PageHeader,
  Panel,
  StatusBadge,
} from "@/components/ui";
import { translate } from "@/lib/copy";
import { changeDriverStatus, updateDriver } from "@/lib/fleet-actions";
import { FLEET } from "@/lib/fleet-copy";
import { driverInputs } from "@/lib/fleet-forms";
import { fetchDriver } from "@/lib/fleet-queries";
import { toLocale } from "@/lib/i18n";
import { labelOf } from "@/lib/labels";
import { P } from "@/lib/permissions";
import { fetchHubChoices, fetchVehicleChoices } from "@/lib/queries";
import { hasPermission, requireSession } from "@/lib/session";

/** What can happen next to a driver, by where they stand now. */
const NEXT: Readonly<Record<string, readonly ("activate" | "suspend" | "deactivate")[]>> = {
  PENDING: ["activate"],
  ACTIVE: ["suspend", "deactivate"],
  SUSPENDED: ["activate", "deactivate"],
  INACTIVE: ["activate"],
};
const NOTES = {
  activate: "activateNote",
  suspend: "suspendNote",
  deactivate: "deactivateNote",
} as const;

export default async function DriverPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale: raw, id } = await params;
  const locale = toLocale(raw);
  const t = translate(FLEET, locale);
  const session = await requireSession(locale);
  if (!hasPermission(session, P.DRIVER_READ)) {
    notFound();
  }
  const [driver, hubs, vehicles] = await Promise.all([
    fetchDriver(id),
    fetchHubChoices(),
    fetchVehicleChoices(),
  ]);
  const nameOf = (choices: typeof hubs, value: string | null) =>
    choices.find((choice) => choice.value === value)?.label ?? "—";
  const mayChange = hasPermission(session, P.DRIVER_UPDATE);
  const onFile = (held: boolean) => (held ? t.onFile : t.notOnFile);

  return (
    <div className="max-w-5xl space-y-4">
      <BackLink href={`/${locale}/fleet`} label={t.back} />
      <PageHeader title={driver.fullName}>
        <div className="flex flex-wrap items-center gap-3">
          <StatusBadge kind="account" status={driver.status} locale={locale} />
          {hasPermission(session, P.COD_REMIT_RECEIVE) ? (
            <Link href={`/${locale}/finance/cash/${id}`} className={LINK_BUTTON_CLASS}>
              {t.cash}
            </Link>
          ) : null}
        </div>
      </PageHeader>

      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <Facts
          items={[
            {
              label: t.employeeCode,
              value: <span className="ltr-isolate">{driver.employeeCode}</span>,
            },
            {
              label: t.phone,
              value: (
                <a href={`tel:${driver.phone}`} className="ltr-isolate text-brand hover:underline">
                  {driver.phone}
                </a>
              ),
            },
            { label: t.employment, value: labelOf("employment", driver.employmentType, locale) },
            { label: t.homeHub, value: <bdi>{nameOf(hubs, driver.homeHubId)}</bdi> },
            {
              label: t.usualVehicle,
              value: (
                <span className="ltr-isolate">{nameOf(vehicles, driver.defaultVehicleId)}</span>
              ),
            },
            {
              label: t.licenceExpiry,
              value: <Expiry day={driver.licenceExpiryAt} locale={locale} />,
            },
            { label: t.licenceNumber, value: onFile(driver.hasLicence) },
            { label: t.nationalId, value: onFile(driver.hasNationalId) },
            { label: t.language, value: labelOf("language", driver.locale, locale) },
            { label: t.appVersion, value: driver.appVersion ?? t.neverConnected },
          ]}
        />
      </div>

      {mayChange ? (
        <Panel title={t.status}>
          <div className="space-y-3">
            {(NEXT[driver.status] ?? []).map((to) => (
              <Disclosure key={`${driver.status}-${to}`} label={t[to]}>
                <ActionForm
                  action={changeDriverStatus}
                  locale={locale}
                  submit={t[to]}
                  tone={to === "activate" ? "primary" : "danger"}
                  note={t[NOTES[to]]}
                  hidden={{ driverId: id, to }}
                />
              </Disclosure>
            ))}
          </div>
        </Panel>
      ) : null}

      {mayChange ? (
        <Panel title={t.edit}>
          <ActionForm
            action={updateDriver}
            locale={locale}
            submit={t.save}
            done={t.saved}
            columns={2}
            hidden={{ driverId: id }}
            inputs={driverInputs(locale, { hubs, vehicles }, driver)}
          />
        </Panel>
      ) : null}

      <Remarks subjectType="DRIVER" subjectId={id} session={session} locale={locale} />
    </div>
  );
}
