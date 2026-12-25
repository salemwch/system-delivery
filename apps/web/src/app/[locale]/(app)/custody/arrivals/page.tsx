import { notFound } from "next/navigation";

import { ScanBox } from "@/components/scan-box";
import { BackLink, EmptyState, PageHeader, Panel, Tabs } from "@/components/ui";
import { translate } from "@/lib/copy";
import { bookIn } from "@/lib/custody-actions";
import { CUSTODY } from "@/lib/custody-copy";
import { toLocale } from "@/lib/i18n";
import { P } from "@/lib/permissions";
import { fetchHubChoices } from "@/lib/queries";
import { hasPermission, requireSession, worksAt } from "@/lib/session";

/** Parcels that come in without a manifest: a pickup round, or a van's undelivered ones. */
export default async function ArrivalsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ hub?: string }>;
}) {
  const { locale: raw } = await params;
  const locale = toLocale(raw);
  const t = translate(CUSTODY, locale);
  const session = await requireSession(locale);
  if (!hasPermission(session, P.MANIFEST_RECEIVE)) {
    notFound();
  }
  const base = `/${locale}/custody`;
  const { hub: asked } = await searchParams;
  const hubs = (await fetchHubChoices()).filter((hub) => worksAt(session, hub.value));
  const here = hubs.find((hub) => hub.value === asked) ?? hubs[0];

  return (
    <div className="max-w-3xl space-y-4">
      <BackLink href={base} label={t.back} />
      <PageHeader title={t.arrivals} />
      {here === undefined ? (
        <EmptyState>{t.noHub}</EmptyState>
      ) : (
        <>
          {hubs.length === 1 ? null : (
            <Tabs
              tabs={hubs.map((hub) => ({
                label: hub.label,
                href: `${base}/arrivals?hub=${hub.value}`,
                active: hub.value === here.value,
              }))}
            />
          )}
          <Panel title={here.label} hint={t.arrivalsHint}>
            <ScanBox
              key={here.value}
              scan={bookIn.bind(null, locale, here.value)}
              locale={locale}
            />
          </Panel>
        </>
      )}
    </div>
  );
}
