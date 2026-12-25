import Link from "next/link";
import { notFound } from "next/navigation";

import { DataTable, EmptyState, LINK_BUTTON_CLASS, PageHeader, StatusBadge } from "@/components/ui";
import { translate } from "@/lib/copy";
import { MESSAGES, toLocale } from "@/lib/i18n";
import { labelOf } from "@/lib/labels";
import { NETWORK } from "@/lib/network-copy";
import { P } from "@/lib/permissions";
import { fetchHubs } from "@/lib/queries";
import { hasPermission, requireSession } from "@/lib/session";

export default async function NetworkPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: raw } = await params;
  const locale = toLocale(raw);
  const t = translate(NETWORK, locale);
  const messages = MESSAGES[locale];
  const session = await requireSession(locale);
  if (!hasPermission(session, P.HUB_READ)) {
    notFound();
  }
  const hubs = await fetchHubs();
  const nameOf = new Map(hubs.data.map((hub) => [hub.id, hub.name]));
  const base = `/${locale}/network`;

  return (
    <div className="space-y-4">
      <PageHeader title={messages.network}>
        {hasPermission(session, P.HUB_MANAGE) ? (
          <Link href={`${base}/new`} className={LINK_BUTTON_CLASS}>
            {t.add}
          </Link>
        ) : null}
      </PageHeader>
      {hubs.data.length === 0 ? (
        <EmptyState>{t.empty}</EmptyState>
      ) : (
        <DataTable headers={[t.name, t.code, t.type, messages.status, t.parent]}>
          {hubs.data.map((hub) => (
            <tr key={hub.id} className="hover:bg-slate-50">
              <td className="px-4 py-3 text-sm font-medium">
                <Link href={`${base}/${hub.id}`} className="text-brand hover:underline">
                  <bdi>{hub.name}</bdi>
                </Link>
              </td>
              <td className="px-4 py-3 text-sm">
                <span className="ltr-isolate font-mono">{hub.code}</span>
              </td>
              <td className="px-4 py-3 text-sm">{labelOf("hubType", hub.type, locale)}</td>
              <td className="px-4 py-3">
                <StatusBadge kind="account" status={hub.status} locale={locale} />
              </td>
              <td className="px-4 py-3 text-sm">
                <bdi>{nameOf.get(hub.parentHubId ?? "") ?? "—"}</bdi>
              </td>
            </tr>
          ))}
        </DataTable>
      )}
    </div>
  );
}
