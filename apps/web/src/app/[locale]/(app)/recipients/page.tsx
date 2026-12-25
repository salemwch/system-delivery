import Link from "next/link";
import { notFound } from "next/navigation";

import {
  DataTable,
  EmptyState,
  INPUT_CLASS,
  LINK_BUTTON_CLASS,
  NextPage,
  PageHeader,
} from "@/components/ui";
import { timezone } from "@/lib/config";
import { translate } from "@/lib/copy";
import { filled } from "@/lib/form-data";
import { formatDateTime } from "@/lib/format";
import { toLocale } from "@/lib/i18n";
import { P } from "@/lib/permissions";
import { RECIPIENTS } from "@/lib/recipient-copy";
import { fetchRecipients } from "@/lib/recipient-queries";
import { hasPermission, requireSession } from "@/lib/session";

/**
 * Everybody the courier has delivered to, with how it went.
 *
 * In a cash-on-delivery market the person who refuses every parcel costs two
 * trips each time, and this is where that shows.
 */
export default async function RecipientsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ cursor?: string; q?: string; blocked?: string }>;
}) {
  const { locale: raw } = await params;
  const locale = toLocale(raw);
  const t = translate(RECIPIENTS, locale);
  const session = await requireSession(locale);
  if (!hasPermission(session, P.RECIPIENT_READ)) {
    notFound();
  }
  const query = await searchParams;
  const base = `/${locale}/recipients`;
  const filters = {
    // The API refuses a one-letter search: it would match everyone.
    ...((query.q ?? "").trim().length < 2 ? {} : filled("q", query.q)),
    ...filled("blocked", query.blocked),
  };
  const people = await fetchRecipients(query.cursor, filters);

  return (
    <div className="space-y-4">
      <PageHeader title={t.recipients} />

      <form className="flex flex-wrap items-end gap-3">
        <input
          type="search"
          name="q"
          defaultValue={query.q}
          placeholder={t.search}
          aria-label={t.search}
          className={`${INPUT_CLASS} max-w-sm`}
        />
        <label className="inline-flex min-h-11 items-center gap-2 text-sm">
          <input
            type="checkbox"
            name="blocked"
            value="true"
            defaultChecked={query.blocked === "true"}
            className="size-4"
          />
          {t.blockedOnly}
        </label>
        <button type="submit" className={LINK_BUTTON_CLASS}>
          {t.apply}
        </button>
      </form>

      {people.data.length === 0 ? (
        <EmptyState>{t.empty}</EmptyState>
      ) : (
        <DataTable headers={[t.name, t.phone, t.shipments, t.delivered, t.failed, t.lastShipment]}>
          {people.data.map((person) => (
            <tr key={person.id} className="hover:bg-slate-50">
              <td className="px-4 py-3 text-sm">
                <Link
                  href={`${base}/${person.id}`}
                  className="font-medium text-brand hover:underline"
                >
                  <bdi>{person.fullName}</bdi>
                </Link>
                {person.isBlocked ? (
                  <span className="ms-2 rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-800">
                    {t.blocked}
                  </span>
                ) : null}
              </td>
              <td className="px-4 py-3 text-sm">
                <span className="ltr-isolate">{person.phone}</span>
              </td>
              <td className="px-4 py-3 text-sm tabular-nums">{person.totalShipments}</td>
              <td className="px-4 py-3 text-sm tabular-nums">{person.successfulDeliveries}</td>
              <td className="px-4 py-3 text-sm tabular-nums">{person.failedDeliveries}</td>
              <td className="px-4 py-3 text-sm text-slate-600">
                {person.lastShipmentAt === null
                  ? "—"
                  : formatDateTime(person.lastShipmentAt, locale, timezone())}
              </td>
            </tr>
          ))}
        </DataTable>
      )}
      <NextPage cursor={people.cursor} base={base} query={filters} locale={locale} />
    </div>
  );
}
