import { NotePanel } from "./note-panel";
import { timezone } from "@/lib/config";
import { formatDateTime } from "@/lib/format";
import type { Locale } from "@/lib/i18n";
import { P } from "@/lib/permissions";
import { fetchNotesFor } from "@/lib/queries";
import { hasPermission } from "@/lib/session";
import type { Session } from "@/lib/session";

/** The internal remarks on one parcel, merchant or driver. Nothing at all for who may not read them. */
export async function Remarks({
  subjectType,
  subjectId,
  session,
  locale,
}: {
  subjectType: "SHIPMENT" | "MERCHANT" | "DRIVER";
  subjectId: string;
  session: Session;
  locale: Locale;
}) {
  if (!hasPermission(session, P.NOTE_READ)) {
    return null;
  }
  const notes = await fetchNotesFor(subjectType, subjectId);
  return (
    <NotePanel
      locale={locale}
      subjectType={subjectType}
      subjectId={subjectId}
      canWrite={hasPermission(session, P.NOTE_MANAGE)}
      notes={notes.map((note) => ({
        id: note.id,
        body: note.body,
        authorName: note.authorName,
        pinned: note.pinned,
        resolvedAt: note.resolvedAt,
        // Formatted here: a client component has no courier timezone to use.
        writtenAt: formatDateTime(note.createdAt, locale, timezone()),
      }))}
    />
  );
}
