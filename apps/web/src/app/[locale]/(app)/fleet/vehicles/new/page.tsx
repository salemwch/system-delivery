import { randomUUID } from "node:crypto";

import { notFound } from "next/navigation";

import { ActionForm } from "@/components/action-form";
import { BackLink, PageHeader, Panel } from "@/components/ui";
import { translate } from "@/lib/copy";
import { createVehicle } from "@/lib/fleet-actions";
import { FLEET } from "@/lib/fleet-copy";
import { vehicleInputs } from "@/lib/fleet-forms";
import { toLocale } from "@/lib/i18n";
import { P } from "@/lib/permissions";
import { fetchHubChoices } from "@/lib/queries";
import { hasPermission, requireSession } from "@/lib/session";

export default async function NewVehiclePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: raw } = await params;
  const locale = toLocale(raw);
  const t = translate(FLEET, locale);
  if (!hasPermission(await requireSession(locale), P.VEHICLE_MANAGE)) {
    notFound();
  }
  const hubs = await fetchHubChoices();

  return (
    <div className="max-w-3xl space-y-4">
      <BackLink href={`/${locale}/fleet?view=vehicles`} label={t.back} />
      <PageHeader title={t.addVehicle} />
      <Panel title={t.addVehicle} hint={t.capacityHint}>
        <ActionForm
          action={createVehicle}
          locale={locale}
          submit={t.addVehicle}
          columns={2}
          hidden={{ requestKey: randomUUID() }}
          inputs={vehicleInputs(locale, hubs)}
        />
      </Panel>
    </div>
  );
}
