import { notFound } from "next/navigation";

import { NoteQueueRow } from "@/components/note-queue-row";
import { DataTable, NextPage, PageHeader, Tabs } from "@/components/ui";
import { timezone } from "@/lib/config";
import { formatDateTime } from "@/lib/format";
import { MESSAGES, toLocale } from "@/lib/i18n";
import { P } from "@/lib/permissions";
import { fetchNotes } from "@/lib/queries";
import { hasPermission, requireSession } from "@/lib/session";

/**
 * Remarques — the open queue.
 *
 * The whole point of this page is that it is a WORK LIST, not an archive:
 * unresolved remarks, newest first, each with the button that clears it. The
 * resolved tab exists so a supervisor can check what was done, and is never the
 * default — a queue that shows everything ever written is not a queue.
 */
export default async function NotesPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ cursor?: string; resolved?: string }>;
}) {
  const { locale: raw } = await params;
  const locale = toLocale(raw);
  const messages = MESSAGES[locale];
  const tz = timezone();
  const query = await searchParams;

  const session = await requireSession(locale);
  if (!hasPermission(session, P.NOTE_READ)) {
    notFound();
  }
  const canWrite = hasPermission(session, P.NOTE_MANAGE);

  const resolved = query.resolved === "true";
  const result = await fetchNotes(query.cursor, { resolved: String(resolved) });

  const base = `/${locale}/remarks`;
  const tabs = [
    { label: messages.openRemarks, href: base, active: !resolved },
    { label: messages.resolvedRemarks, href: `${base}?resolved=true`, active: resolved },
  ];

  return (
    <div className="space-y-4">
      <PageHeader title={messages.remarks} />

      <Tabs tabs={tabs} />

      <DataTable
        headers={[
          messages.subject,
          messages.internalRemarks,
          locale === "ar" ? "الكاتب" : locale === "fr" ? "Auteur" : "Author",
          locale === "ar" ? "التاريخ" : locale === "fr" ? "Date" : "Date",
          "",
        ]}
      >
        {result.data.map((note) => (
          <NoteQueueRow
            key={note.id}
            locale={locale}
            note={note}
            href={subjectHref(locale, note.subjectType, note.subjectId)}
            writtenAt={formatDateTime(note.createdAt, locale, tz)}
            canWrite={canWrite}
          />
        ))}
      </DataTable>

      <NextPage
        cursor={result.cursor}
        base={base}
        query={{ resolved: resolved ? "true" : undefined }}
        locale={locale}
      />
    </div>
  );
}

/**
 * Where the remark's subject lives.
 *
 * A driver has no detail route yet, so those rows link to the fleet list rather
 * than to a 404. Worth doing here rather than hiding the link: a remark whose
 * subject is unreachable is still a remark somebody has to act on.
 */
function subjectHref(locale: string, subjectType: string, subjectId: string): string {
  switch (subjectType) {
    case "SHIPMENT":
      return `/${locale}/shipments/${subjectId}`;
    case "MERCHANT":
      return `/${locale}/merchants/${subjectId}`;
    default:
      return `/${locale}/fleet`;
  }
}
