import { notFound } from "next/navigation";

import { ExceptionList } from "@/components/exception-list";
import { BackLink, EmptyState, NextPage, PageHeader, Tabs } from "@/components/ui";
import { translate } from "@/lib/copy";
import { DISPATCH } from "@/lib/dispatch-copy";
import { fetchExceptions } from "@/lib/dispatch-queries";
import { MESSAGES, toLocale } from "@/lib/i18n";
import { P } from "@/lib/permissions";
import { hasPermission, requireSession } from "@/lib/session";

/** Every exception, and the record of how the closed ones were dealt with. */
export default async function ExceptionsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ cursor?: string; status?: string }>;
}) {
  const { locale: raw } = await params;
  const locale = toLocale(raw);
  const t = translate(DISPATCH, locale);
  const query = await searchParams;
  const session = await requireSession(locale);
  if (!hasPermission(session, P.ROUTE_CREATE)) {
    notFound();
  }

  const status = query.status === "RESOLVED" ? "RESOLVED" : "OPEN";
  const result = await fetchExceptions(status, query.cursor);
  const base = `/${locale}/dispatch/exceptions`;

  return (
    <div className="space-y-4">
      <BackLink href={`/${locale}/dispatch`} label={t.board} />
      <PageHeader title={t.exceptions} />
      <Tabs
        tabs={[
          { label: t.open, href: base, active: status === "OPEN" },
          { label: t.resolved, href: `${base}?status=RESOLVED`, active: status === "RESOLVED" },
        ]}
      />
      {result.data.length === 0 ? (
        <EmptyState>{status === "OPEN" ? t.noExceptions : MESSAGES[locale].noResults}</EmptyState>
      ) : (
        <div className="rounded-xl border border-slate-200 bg-white px-4">
          <ExceptionList exceptions={result.data} locale={locale} />
        </div>
      )}
      <NextPage cursor={result.cursor} base={base} query={{ status }} locale={locale} />
    </div>
  );
}
