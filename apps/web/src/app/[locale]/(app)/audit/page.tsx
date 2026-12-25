import { DataTable, NextPage, PageHeader } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { MESSAGES, toLocale } from "@/lib/i18n";
import { timezone } from "@/lib/config";
import { fetchAudit } from "@/lib/queries";

export default async function AuditPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ cursor?: string }>;
}) {
  const { locale: raw } = await params;
  const locale = toLocale(raw);
  const messages = MESSAGES[locale];
  const tz = timezone();
  const query = await searchParams;

  const result = await fetchAudit(query.cursor);

  return (
    <div className="space-y-4">
      <PageHeader title={messages.audit} />

      <DataTable
        headers={[
          locale === "ar" ? "الإجراء" : locale === "fr" ? "Action" : "Action",
          locale === "ar" ? "النوع" : locale === "fr" ? "Entité" : "Entity",
          locale === "ar" ? "المستخدم" : locale === "fr" ? "Utilisateur" : "User",
          locale === "ar" ? "التاريخ" : locale === "fr" ? "Date" : "Date",
        ]}
      >
        {result.data.map((a) => (
          <tr key={a.id} className="hover:bg-slate-50">
            <td className="px-4 py-3 text-sm font-medium">{a.action}</td>
            <td className="px-4 py-3 text-sm">
              <span className="text-slate-600">{a.resourceType}</span>
              <span className="ms-1 ltr-isolate font-mono text-xs text-slate-400">
                {a.resourceId === null ? "—" : a.resourceId.slice(0, 8)}
              </span>
            </td>
            <td className="px-4 py-3 text-sm ltr-isolate">{a.actorLabel ?? a.actorType}</td>
            <td className="px-4 py-3 text-sm text-slate-500">
              {formatDateTime(a.createdAt, locale, tz)}
            </td>
          </tr>
        ))}
      </DataTable>

      <NextPage cursor={result.cursor} base={`/${locale}/audit`} locale={locale} />
    </div>
  );
}
