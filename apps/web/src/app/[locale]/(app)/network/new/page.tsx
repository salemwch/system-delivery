import { randomUUID } from "node:crypto";

import { notFound } from "next/navigation";

import { ActionForm } from "@/components/action-form";
import { BackLink, PageHeader, Panel } from "@/components/ui";
import { translate } from "@/lib/copy";
import { toLocale } from "@/lib/i18n";
import { createHub } from "@/lib/network-actions";
import { NETWORK } from "@/lib/network-copy";
import { hubInputs } from "@/lib/network-forms";
import { P } from "@/lib/permissions";
import { fetchHubs } from "@/lib/queries";
import { hasPermission, requireSession } from "@/lib/session";

export default async function NewHubPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: raw } = await params;
  const locale = toLocale(raw);
  const t = translate(NETWORK, locale);
  if (!hasPermission(await requireSession(locale), P.HUB_MANAGE)) {
    notFound();
  }
  const hubs = await fetchHubs();

  return (
    <div className="max-w-3xl space-y-4">
      <BackLink href={`/${locale}/network`} label={t.back} />
      <PageHeader title={t.add} />
      <Panel title={t.add}>
        <ActionForm
          action={createHub}
          locale={locale}
          submit={t.add}
          columns={2}
          hidden={{ requestKey: randomUUID() }}
          inputs={[
            {
              name: "code",
              label: t.code,
              kind: "code",
              required: true,
              maxLength: 50,
              hint: t.codeHint,
            },
            ...hubInputs(locale, hubs.data),
            { name: "address", label: t.address, required: true, maxLength: 500 },
            { name: "city", label: t.city, required: true, maxLength: 200 },
            {
              name: "position",
              label: t.position,
              kind: "code",
              required: true,
              maxLength: 2000,
              hint: t.positionHint,
            },
          ]}
        />
      </Panel>
    </div>
  );
}
