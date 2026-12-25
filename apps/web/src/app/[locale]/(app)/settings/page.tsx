import Link from "next/link";
import { notFound } from "next/navigation";

import { PageHeader } from "@/components/ui";
import { translate } from "@/lib/copy";
import { MESSAGES, toLocale } from "@/lib/i18n";
import { P } from "@/lib/permissions";
import { hasPermission, requireSession } from "@/lib/session";
import { SETTINGS } from "@/lib/settings-copy";

/**
 * Tenant configuration.
 *
 * Gated on `feature:manage` — OWNER only — because everything reachable from
 * here changes behaviour for the whole company: the copy every customer reads,
 * and the territories dispatch routes against.
 *
 * Every section here is backed by something real. A settings screen that lists
 * a heading with nothing behind it teaches an operator that the menu lies.
 */
export default async function SettingsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: raw } = await params;
  const locale = toLocale(raw);
  const messages = MESSAGES[locale];
  const t = translate(SETTINGS, locale);
  const session = await requireSession(locale);

  if (!hasPermission(session, P.FEATURE_MANAGE)) {
    notFound();
  }

  const sections = [
    { path: "general", title: messages.generalSettings, hint: t.generalHint },
    { path: "operations", title: t.operations, hint: t.operationsHint },
    { path: "options", title: messages.optionsSettings, hint: t.optionsHint },
    { path: "email", title: messages.emailSettings, hint: t.emailHint },
    { path: "templates", title: messages.smsTemplates, hint: t.templatesHint },
    { path: "zones", title: messages.zones, hint: t.zonesHint },
    { path: "cities", title: messages.cities, hint: t.citiesHint },
  ];

  return (
    <div className="space-y-4">
      <PageHeader title={messages.settings} />

      <div className="grid gap-4 sm:grid-cols-2">
        {sections.map((section) => (
          <Link
            key={section.path}
            href={`/${locale}/settings/${section.path}`}
            className="rounded-xl border border-slate-200 bg-white p-4 transition hover:border-brand"
          >
            <p className="font-semibold text-slate-900">{section.title}</p>
            <p className="mt-1 text-sm text-slate-500">{section.hint}</p>
          </Link>
        ))}
      </div>
    </div>
  );
}
