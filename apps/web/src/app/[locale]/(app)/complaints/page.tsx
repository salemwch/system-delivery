import Link from "next/link";
import { notFound } from "next/navigation";

import {
  DataTable,
  EmptyState,
  FilterSelect,
  LINK_BUTTON_CLASS,
  NextPage,
  PageHeader,
  StatusBadge,
} from "@/components/ui";
import { COMPLAINTS } from "@/lib/complaint-copy";
import { fetchComplaints } from "@/lib/complaint-queries";
import { timezone } from "@/lib/config";
import { translate } from "@/lib/copy";
import { filled } from "@/lib/form-data";
import { formatDateTime } from "@/lib/format";
import { MESSAGES, toLocale } from "@/lib/i18n";
import { labelOf, optionsOf } from "@/lib/labels";
import { P } from "@/lib/permissions";
import { hasPermission, requireSession } from "@/lib/session";

/** What people complained about, newest first, with what is late standing out. */
export default async function ComplaintsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ cursor?: string; status?: string; type?: string; overdueOnly?: string }>;
}) {
  const { locale: raw } = await params;
  const locale = toLocale(raw);
  const t = translate(COMPLAINTS, locale);
  const messages = MESSAGES[locale];
  const tz = timezone();
  const session = await requireSession(locale);
  if (!hasPermission(session, P.COMPLAINT_READ)) {
    notFound();
  }
  const query = await searchParams;
  const base = `/${locale}/complaints`;
  const filters = {
    ...filled("status", query.status),
    ...filled("type", query.type),
    ...filled("overdueOnly", query.overdueOnly),
  };
  const complaints = await fetchComplaints(query.cursor, filters);

  return (
    <div className="space-y-4">
      <PageHeader title={messages.complaints}>
        {hasPermission(session, P.COMPLAINT_CREATE) ? (
          <Link href={`${base}/new`} className={LINK_BUTTON_CLASS}>
            {t.raise}
          </Link>
        ) : null}
      </PageHeader>

      <form className="flex flex-wrap items-end gap-3">
        <FilterSelect
          name="status"
          label={messages.status}
          all={t.all}
          value={query.status}
          options={optionsOf("complaint", locale)}
        />
        <FilterSelect
          name="type"
          label={t.type}
          all={t.all}
          value={query.type}
          options={optionsOf("complaintType", locale)}
        />
        <label className="inline-flex min-h-11 items-center gap-2 text-sm">
          <input
            type="checkbox"
            name="overdueOnly"
            value="true"
            defaultChecked={query.overdueOnly === "true"}
            className="size-4 accent-brand"
          />
          {t.lateOnly}
        </label>
        <button type="submit" className={LINK_BUTTON_CLASS}>
          {t.show}
        </button>
      </form>

      {complaints.data.length === 0 ? (
        <EmptyState>{t.empty}</EmptyState>
      ) : (
        <DataTable
          headers={[t.code, messages.status, t.type, t.about, t.severity, t.handler, t.due]}
        >
          {complaints.data.map((complaint) => (
            <tr key={complaint.id} className="hover:bg-slate-50">
              <td className="px-4 py-3">
                <Link
                  href={`${base}/${complaint.id}`}
                  className="ltr-isolate font-mono text-sm text-brand hover:underline"
                >
                  {complaint.code}
                </Link>
              </td>
              <td className="px-4 py-3">
                <StatusBadge kind="complaint" status={complaint.status} locale={locale} />
              </td>
              <td className="px-4 py-3 text-sm">
                {labelOf("complaintType", complaint.type, locale)}
              </td>
              <td className="px-4 py-3 text-sm">
                {complaint.trackingNumber === null ? null : (
                  <span className="ltr-isolate me-2 font-mono">{complaint.trackingNumber}</span>
                )}
                <bdi className="text-slate-600">
                  {complaint.merchantName ?? complaint.driverName ?? complaint.recipientName ?? ""}
                </bdi>
              </td>
              <td className="px-4 py-3 text-sm">
                {labelOf("severity", complaint.severity, locale)}
              </td>
              <td className="px-4 py-3 text-sm">
                <bdi>{complaint.assignedToName ?? "—"}</bdi>
              </td>
              <td className="px-4 py-3 text-sm">
                {complaint.slaDueAt === null ? (
                  "—"
                ) : (
                  <span className={complaint.slaBreached ? "font-semibold text-red-700" : ""}>
                    {formatDateTime(complaint.slaDueAt, locale, tz)}
                    {complaint.slaBreached ? ` · ${t.late}` : null}
                  </span>
                )}
              </td>
            </tr>
          ))}
        </DataTable>
      )}

      <NextPage cursor={complaints.cursor} base={base} query={filters} locale={locale} />
    </div>
  );
}
