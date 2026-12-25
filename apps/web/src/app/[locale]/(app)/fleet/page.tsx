import Link from "next/link";
import { notFound } from "next/navigation";

import { Expiry } from "@/components/expiry";
import {
  DataTable,
  EmptyState,
  LINK_BUTTON_CLASS,
  NextPage,
  PageHeader,
  StatusBadge,
  Tabs,
} from "@/components/ui";
import { translate } from "@/lib/copy";
import { FLEET } from "@/lib/fleet-copy";
import { filled } from "@/lib/form-data";
import { MESSAGES, toLocale } from "@/lib/i18n";
import type { Locale } from "@/lib/i18n";
import { labelOf } from "@/lib/labels";
import { P } from "@/lib/permissions";
import { fetchDrivers, fetchHubs, fetchVehicles } from "@/lib/queries";
import { hasPermission, requireSession } from "@/lib/session";

const STATUSES = {
  drivers: ["PENDING", "ACTIVE", "SUSPENDED", "INACTIVE"],
  vehicles: ["ACTIVE", "MAINTENANCE", "INACTIVE"],
} as const;

/** Who can drive, and what they can drive. */
export default async function FleetPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ view?: string; status?: string; cursor?: string }>;
}) {
  const { locale: raw } = await params;
  const locale = toLocale(raw);
  const t = translate(FLEET, locale);
  const session = await requireSession(locale);
  if (!hasPermission(session, P.DRIVER_READ)) {
    notFound();
  }
  const query = await searchParams;
  const view = query.view === "vehicles" ? "vehicles" : "drivers";
  const status = STATUSES[view].find((known) => known === query.status);
  const base = `/${locale}/fleet`;
  const mayAdd = hasPermission(session, view === "drivers" ? P.DRIVER_CREATE : P.VEHICLE_MANAGE);

  return (
    <div className="space-y-4">
      <PageHeader title={MESSAGES[locale].fleet}>
        {mayAdd ? (
          <Link href={`${base}/${view}/new`} className={LINK_BUTTON_CLASS}>
            {view === "drivers" ? t.addDriver : t.addVehicle}
          </Link>
        ) : null}
      </PageHeader>
      <Tabs
        tabs={[
          { label: t.drivers, href: base, active: view === "drivers" },
          { label: t.vehicles, href: `${base}?view=vehicles`, active: view === "vehicles" },
        ]}
      />
      <Tabs
        tabs={[
          { label: t.all, href: `${base}?view=${view}`, active: status === undefined },
          ...STATUSES[view].map((known) => ({
            label: labelOf("account", known, locale),
            href: `${base}?view=${view}&status=${known}`,
            active: known === status,
          })),
        ]}
      />
      {view === "drivers" ? (
        <Drivers locale={locale} status={status} cursor={query.cursor} />
      ) : (
        <Vehicles locale={locale} status={status} cursor={query.cursor} />
      )}
    </div>
  );
}

interface ListProps {
  readonly locale: Locale;
  readonly status: string | undefined;
  readonly cursor: string | undefined;
}

async function Drivers({ locale, status, cursor }: ListProps) {
  const t = translate(FLEET, locale);
  const [drivers, hubs] = await Promise.all([fetchDrivers(cursor, 50, status), fetchHubs()]);
  const hubName = new Map(hubs.data.map((hub) => [hub.id, hub.name]));
  if (drivers.data.length === 0) {
    return <EmptyState>{t.noDrivers}</EmptyState>;
  }
  return (
    <>
      <DataTable
        headers={[
          t.name,
          t.employeeCode,
          t.phone,
          MESSAGES[locale].status,
          t.homeHub,
          t.licenceExpiry,
        ]}
      >
        {drivers.data.map((driver) => (
          <tr key={driver.id} className="hover:bg-slate-50">
            <td className="px-4 py-3 text-sm font-medium">
              <Link
                href={`/${locale}/fleet/drivers/${driver.id}`}
                className="text-brand hover:underline"
              >
                <bdi>{driver.fullName}</bdi>
              </Link>
            </td>
            <td className="px-4 py-3 text-sm">
              <span className="ltr-isolate">{driver.employeeCode}</span>
            </td>
            <td className="px-4 py-3 text-sm">
              <span className="ltr-isolate">{driver.phone}</span>
            </td>
            <td className="px-4 py-3">
              <StatusBadge kind="account" status={driver.status} locale={locale} />
            </td>
            <td className="px-4 py-3 text-sm">
              <bdi>{hubName.get(driver.homeHubId ?? "") ?? "—"}</bdi>
            </td>
            <td className="px-4 py-3 text-sm">
              <Expiry day={driver.licenceExpiryAt} locale={locale} />
            </td>
          </tr>
        ))}
      </DataTable>
      <NextPage
        cursor={drivers.cursor}
        base={`/${locale}/fleet`}
        query={filled("status", status)}
        locale={locale}
      />
    </>
  );
}

async function Vehicles({ locale, status, cursor }: ListProps) {
  const t = translate(FLEET, locale);
  const vehicles = await fetchVehicles(cursor, 50, status);
  if (vehicles.data.length === 0) {
    return <EmptyState>{t.noVehicles}</EmptyState>;
  }
  return (
    <>
      <DataTable
        headers={[t.plate, t.type, t.model, MESSAGES[locale].status, t.insurance, t.inspection]}
      >
        {vehicles.data.map((vehicle) => (
          <tr key={vehicle.id} className="hover:bg-slate-50">
            <td className="px-4 py-3 text-sm font-medium">
              <Link
                href={`/${locale}/fleet/vehicles/${vehicle.id}`}
                className="ltr-isolate text-brand hover:underline"
              >
                {vehicle.plateNumber}
              </Link>
            </td>
            <td className="px-4 py-3 text-sm">{labelOf("vehicleType", vehicle.type, locale)}</td>
            <td className="px-4 py-3 text-sm">
              <bdi>
                {[vehicle.make, vehicle.model].filter((part) => part !== null).join(" ") || "—"}
              </bdi>
            </td>
            <td className="px-4 py-3">
              <StatusBadge kind="account" status={vehicle.status} locale={locale} />
            </td>
            <td className="px-4 py-3 text-sm">
              <Expiry day={vehicle.insuranceExpiryAt} locale={locale} />
            </td>
            <td className="px-4 py-3 text-sm">
              <Expiry day={vehicle.inspectionExpiryAt} locale={locale} />
            </td>
          </tr>
        ))}
      </DataTable>
      <NextPage
        cursor={vehicles.cursor}
        base={`/${locale}/fleet`}
        query={{ view: "vehicles", ...filled("status", status) }}
        locale={locale}
      />
    </>
  );
}
