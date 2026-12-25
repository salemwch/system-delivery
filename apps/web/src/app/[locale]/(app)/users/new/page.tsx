import { randomUUID } from "node:crypto";

import { notFound } from "next/navigation";

import { ActionForm } from "@/components/action-form";
import { BackLink, PageHeader, Panel } from "@/components/ui";
import { translate } from "@/lib/copy";
import { toLocale } from "@/lib/i18n";
import { P } from "@/lib/permissions";
import { fetchHubChoices } from "@/lib/queries";
import { hasPermission, requireSession } from "@/lib/session";
import { createUser } from "@/lib/user-actions";
import { USERS } from "@/lib/user-copy";
import { profileInputs, rolesInput } from "@/lib/user-forms";

export default async function NewUserPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: raw } = await params;
  const locale = toLocale(raw);
  const t = translate(USERS, locale);
  if (!hasPermission(await requireSession(locale), P.USER_MANAGE)) {
    notFound();
  }
  const hubs = await fetchHubChoices();

  return (
    <div className="max-w-3xl space-y-4">
      <BackLink href={`/${locale}/users`} label={t.back} />
      <PageHeader title={t.add} />
      <Panel title={t.add} hint={t.addHint}>
        <ActionForm
          action={createUser}
          locale={locale}
          submit={t.add}
          hidden={{ requestKey: randomUUID() }}
          inputs={[
            { name: "email", label: t.email, kind: "email", required: true, maxLength: 254 },
            ...profileInputs(locale, hubs),
            rolesInput(locale),
          ]}
        />
      </Panel>
    </div>
  );
}
