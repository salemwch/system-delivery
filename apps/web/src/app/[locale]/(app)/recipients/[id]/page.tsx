import Link from "next/link";
import { notFound } from "next/navigation";

import { ActionForm } from "@/components/action-form";
import { BackLink, Disclosure, Facts, PageHeader, Panel } from "@/components/ui";
import { timezone } from "@/lib/config";
import { translate } from "@/lib/copy";
import { formatDateTime } from "@/lib/format";
import { toLocale } from "@/lib/i18n";
import { labelOf, optionsOf } from "@/lib/labels";
import { P } from "@/lib/permissions";
import { blockRecipient, unblockRecipient, updateRecipient } from "@/lib/recipient-actions";
import { RECIPIENTS } from "@/lib/recipient-copy";
import { fetchRecipient } from "@/lib/recipient-queries";
import { hasPermission, requireSession } from "@/lib/session";

/** One person: how to reach them, how their deliveries went, and whether we still accept. */
export default async function RecipientPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale: raw, id } = await params;
  const locale = toLocale(raw);
  const t = translate(RECIPIENTS, locale);
  const session = await requireSession(locale);
  if (!hasPermission(session, P.RECIPIENT_READ)) {
    notFound();
  }
  const person = await fetchRecipient(id);

  return (
    <div className="max-w-3xl space-y-6">
      <BackLink href={`/${locale}/recipients`} label={t.recipients} />
      <PageHeader title={person.fullName} />

      {person.isBlocked ? (
        <p role="status" className="rounded-xl border border-red-300 bg-red-50 p-4 text-sm">
          <strong className="text-red-800">{t.blocked}</strong>
          {person.blockReason === null ? null : (
            <>
              {" · "}
              <bdi>{person.blockReason}</bdi>
            </>
          )}
        </p>
      ) : null}

      <Panel title={t.book}>
        <Facts
          items={[
            { label: t.phone, value: <span className="ltr-isolate">{person.phone}</span> },
            {
              label: t.otherPhone,
              value:
                person.phoneAlt === null ? null : (
                  <span className="ltr-isolate">{person.phoneAlt}</span>
                ),
            },
            { label: t.shipments, value: String(person.totalShipments) },
            { label: t.delivered, value: String(person.successfulDeliveries) },
            { label: t.failed, value: String(person.failedDeliveries) },
            {
              label: t.lastShipment,
              value:
                person.lastShipmentAt === null
                  ? null
                  : formatDateTime(person.lastShipmentAt, locale, timezone()),
            },
            {
              label: t.language,
              value:
                person.preferredLanguage === null
                  ? null
                  : labelOf("language", person.preferredLanguage, locale),
            },
            { label: t.notes, value: person.notes === null ? null : <bdi>{person.notes}</bdi> },
          ]}
        />
        {hasPermission(session, P.SHIPMENT_READ) ? (
          <Link
            href={`/${locale}/shipments?q=${encodeURIComponent(person.phone)}`}
            className="text-sm font-medium text-brand hover:underline"
          >
            {t.seeParcels}
          </Link>
        ) : null}
        {hasPermission(session, P.RECIPIENT_UPDATE) ? (
          <Disclosure label={t.edit}>
            <ActionForm
              action={updateRecipient}
              locale={locale}
              submit={t.save}
              done={t.saved}
              note={t.phoneFixed}
              columns={2}
              hidden={{ recipientId: person.id }}
              inputs={[
                {
                  name: "fullName",
                  label: t.name,
                  required: true,
                  maxLength: 200,
                  defaultValue: person.fullName,
                },
                {
                  name: "phoneAlt",
                  label: t.otherPhone,
                  kind: "tel",
                  defaultValue: person.phoneAlt ?? "",
                },
                {
                  name: "preferredLanguage",
                  label: t.language,
                  kind: "select",
                  options: optionsOf("language", locale),
                  emptyLabel: "—",
                  defaultValue: person.preferredLanguage ?? "",
                },
                {
                  name: "notes",
                  label: t.notes,
                  kind: "textarea",
                  maxLength: 1000,
                  hint: t.notesHint,
                  defaultValue: person.notes ?? "",
                },
              ]}
            />
          </Disclosure>
        ) : null}
      </Panel>

      {!hasPermission(session, P.RECIPIENT_BLOCK) ? null : person.isBlocked ? (
        <ActionForm
          action={unblockRecipient}
          locale={locale}
          submit={t.unblock}
          tone="quiet"
          hidden={{ recipientId: person.id }}
        />
      ) : (
        <Disclosure label={t.block}>
          <ActionForm
            action={blockRecipient}
            locale={locale}
            submit={t.block}
            tone="danger"
            note={t.blockNote}
            hidden={{ recipientId: person.id }}
            inputs={[{ name: "reason", label: t.reason, required: true, maxLength: 500 }]}
          />
        </Disclosure>
      )}
    </div>
  );
}
