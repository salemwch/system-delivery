import { notFound } from "next/navigation";

import { ActionForm } from "@/components/action-form";
import { Expiry } from "@/components/expiry";
import { BackLink, Facts, PageHeader, Panel, StatusBadge } from "@/components/ui";
import { translate } from "@/lib/copy";
import { changeVehicleStatus, updateVehicle } from "@/lib/fleet-actions";
import { FLEET } from "@/lib/fleet-copy";
import { vehicleInputs } from "@/lib/fleet-forms";
import { fetchVehicle } from "@/lib/fleet-queries";
import { toLocale } from "@/lib/i18n";
import { labelOf } from "@/lib/labels";
import { P } from "@/lib/permissions";
import { fetchHubChoices } from "@/lib/queries";
import { hasPermission, requireSession } from "@/lib/session";

const STATUSES = ["ACTIVE", "MAINTENANCE", "INACTIVE"] as const;

export default async function VehiclePage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale: raw, id } = await params;
  const locale = toLocale(raw);
  const t = translate(FLEET, locale);
  const session = await requireSession(locale);
  if (!hasPermission(session, P.VEHICLE_READ)) {
    notFound();
  }
  const [vehicle, hubs] = await Promise.all([fetchVehicle(id), fetchHubChoices()]);
  const mayManage = hasPermission(session, P.VEHICLE_MANAGE);

  return (
    <div className="max-w-5xl space-y-4">
      <BackLink href={`/${locale}/fleet?view=vehicles`} label={t.back} />
      <PageHeader title={vehicle.plateNumber}>
        <StatusBadge kind="account" status={vehicle.status} locale={locale} />
      </PageHeader>

      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <Facts
          items={[
            { label: t.type, value: labelOf("vehicleType", vehicle.type, locale) },
            {
              label: t.insurance,
              value: <Expiry day={vehicle.insuranceExpiryAt} locale={locale} />,
            },
            {
              label: t.inspection,
              value: <Expiry day={vehicle.inspectionExpiryAt} locale={locale} />,
            },
            {
              label: t.homeHub,
              value: <bdi>{hubs.find((hub) => hub.value === vehicle.homeHubId)?.label ?? "—"}</bdi>,
            },
          ]}
        />
      </div>

      {mayManage ? (
        <Panel title={t.vehicleStatus}>
          <div className="flex flex-wrap gap-3">
            {STATUSES.filter((status) => status !== vehicle.status).map((status) => (
              <ActionForm
                key={`${vehicle.status}-${status}`}
                action={changeVehicleStatus}
                locale={locale}
                submit={t[`to${status}`]}
                tone={status === "ACTIVE" ? "primary" : "quiet"}
                hidden={{ vehicleId: id, status }}
              />
            ))}
          </div>
        </Panel>
      ) : null}

      {mayManage ? (
        <Panel title={t.edit} hint={t.capacityHint}>
          <ActionForm
            action={updateVehicle}
            locale={locale}
            submit={t.save}
            done={t.saved}
            columns={2}
            hidden={{ vehicleId: id }}
            inputs={vehicleInputs(locale, hubs, vehicle)}
          />
        </Panel>
      ) : null}
    </div>
  );
}
