import { randomUUID } from "node:crypto";

import { notFound } from "next/navigation";

import { ActionForm } from "@/components/action-form";
import { BackLink, PageHeader, Panel } from "@/components/ui";
import { translate } from "@/lib/copy";
import { createDriver } from "@/lib/fleet-actions";
import { FLEET } from "@/lib/fleet-copy";
import { driverInputs } from "@/lib/fleet-forms";
import { toLocale } from "@/lib/i18n";
import { P } from "@/lib/permissions";
import { fetchHubChoices, fetchVehicleChoices } from "@/lib/queries";
import { hasPermission, requireSession } from "@/lib/session";

export default async function NewDriverPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: raw } = await params;
  const locale = toLocale(raw);
  const t = translate(FLEET, locale);
  if (!hasPermission(await requireSession(locale), P.DRIVER_CREATE)) {
    notFound();
  }
  const [hubs, vehicles] = await Promise.all([fetchHubChoices(), fetchVehicleChoices()]);

  return (
    <div className="max-w-3xl space-y-4">
      <BackLink href={`/${locale}/fleet`} label={t.back} />
      <PageHeader title={t.addDriver} />
      <Panel title={t.addDriver}>
        <ActionForm
          action={createDriver}
          locale={locale}
          submit={t.addDriver}
          columns={2}
          hidden={{ requestKey: randomUUID() }}
          inputs={driverInputs(locale, { hubs, vehicles })}
        />
      </Panel>
    </div>
  );
}
