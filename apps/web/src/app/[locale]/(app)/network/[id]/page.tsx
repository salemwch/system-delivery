import { notFound } from "next/navigation";

import { ActionForm } from "@/components/action-form";
import { BackLink, Facts, PageHeader, Panel, StatusBadge } from "@/components/ui";
import { orNotFound } from "@/lib/api";
import { translate } from "@/lib/copy";
import { toLocale } from "@/lib/i18n";
import { labelOf } from "@/lib/labels";
import { changeHubStatus, updateHub } from "@/lib/network-actions";
import { NETWORK } from "@/lib/network-copy";
import { hubInputs } from "@/lib/network-forms";
import { P } from "@/lib/permissions";
import { fetchHub, fetchHubs } from "@/lib/queries";
import { hasPermission, requireSession } from "@/lib/session";

export default async function HubPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale: raw, id } = await params;
  const locale = toLocale(raw);
  const t = translate(NETWORK, locale);
  const session = await requireSession(locale);
  if (!hasPermission(session, P.HUB_READ)) {
    notFound();
  }
  const [hub, hubs] = await Promise.all([orNotFound(fetchHub(id)), fetchHubs()]);
  const open = hub.status === "ACTIVE";
  const at = `${String(hub.latitude)},${String(hub.longitude)}`;

  return (
    <div className="max-w-5xl space-y-4">
      <BackLink href={`/${locale}/network`} label={t.back} />
      <PageHeader title={hub.name}>
        <StatusBadge kind="account" status={hub.status} locale={locale} />
      </PageHeader>

      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <Facts
          items={[
            { label: t.code, value: <span className="ltr-isolate font-mono">{hub.code}</span> },
            { label: t.type, value: labelOf("hubType", hub.type, locale) },
            { label: t.timezone, value: <span className="ltr-isolate">{hub.timezone}</span> },
            {
              label: t.position,
              value: (
                <a
                  href={`https://www.google.com/maps/search/?api=1&query=${at}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-brand hover:underline"
                >
                  {t.map}
                </a>
              ),
            },
          ]}
        />
      </div>

      {hasPermission(session, P.HUB_MANAGE) ? (
        <>
          <Panel title={t.edit}>
            <ActionForm
              action={updateHub}
              locale={locale}
              submit={t.save}
              done={t.saved}
              columns={2}
              hidden={{ hubId: id }}
              inputs={hubInputs(locale, hubs.data, hub)}
            />
          </Panel>
          <Panel title={t.opening}>
            <ActionForm
              key={hub.status}
              action={changeHubStatus}
              locale={locale}
              submit={open ? t.close : t.reopen}
              tone={open ? "danger" : "primary"}
              note={open ? t.closeNote : undefined}
              hidden={{ hubId: id, to: open ? "deactivate" : "activate" }}
            />
          </Panel>
        </>
      ) : null}
    </div>
  );
}
