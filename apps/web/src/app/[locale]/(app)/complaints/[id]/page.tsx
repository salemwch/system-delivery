import { randomUUID } from "node:crypto";

import Link from "next/link";
import { notFound } from "next/navigation";

import { ActionForm } from "@/components/action-form";
import { BackLink, Disclosure, Facts, Panel, StatusBadge } from "@/components/ui";
import { assignComplaint, commentComplaint, decideComplaint } from "@/lib/complaint-actions";
import { COMPLAINTS } from "@/lib/complaint-copy";
import { fetchComplaint, fetchHandlerChoices } from "@/lib/complaint-queries";
import type { ComplaintDetail, ComplaintEntry } from "@/lib/complaint-queries";
import { timezone } from "@/lib/config";
import { translate } from "@/lib/copy";
import { formatDateTime } from "@/lib/format";
import { toLocale } from "@/lib/i18n";
import type { Locale } from "@/lib/i18n";
import { labelOf } from "@/lib/labels";
import { P } from "@/lib/permissions";
import { hasPermission, requireSession } from "@/lib/session";

const CLOSED: readonly string[] = ["RESOLVED", "REJECTED"];

/** One complaint: what was said, who follows it, and the answer that was given. */
export default async function ComplaintPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale: raw, id } = await params;
  const locale = toLocale(raw);
  const t = translate(COMPLAINTS, locale);
  const tz = timezone();
  const session = await requireSession(locale);
  if (!hasPermission(session, P.COMPLAINT_READ)) {
    notFound();
  }
  const can = (permission: string) => hasPermission(session, permission);
  const [complaint, handlers] = await Promise.all([
    fetchComplaint(id),
    can(P.COMPLAINT_ASSIGN) ? fetchHandlerChoices() : [],
  ]);
  const open = !CLOSED.includes(complaint.status);

  return (
    <div className="max-w-5xl space-y-6">
      <BackLink href={`/${locale}/complaints`} label={t.back} />
      <div className="flex flex-wrap items-center gap-4">
        <h1 className="ltr-isolate font-mono text-xl font-bold">{complaint.code}</h1>
        <StatusBadge kind="complaint" status={complaint.status} locale={locale} />
        {complaint.slaBreached ? (
          <span className="text-sm font-semibold text-red-700">{t.late}</span>
        ) : null}
      </div>

      <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-4">
        <p className="text-base whitespace-pre-wrap">
          <bdi>{complaint.description}</bdi>
        </p>
        <Facts
          items={[
            { label: t.type, value: labelOf("complaintType", complaint.type, locale) },
            { label: t.severity, value: labelOf("severity", complaint.severity, locale) },
            {
              label: t.raisedBy,
              value: labelOf("complaintRaiser", complaint.raisedByType, locale),
            },
            {
              label: t.parcel,
              value:
                complaint.shipmentId === null ? null : (
                  <Link
                    href={`/${locale}/shipments/${complaint.shipmentId}`}
                    className="ltr-isolate font-mono text-brand hover:underline"
                  >
                    {complaint.trackingNumber}
                  </Link>
                ),
            },
            {
              label: t.merchant,
              value:
                complaint.merchantName === null ? null : (
                  <Link
                    href={`/${locale}/merchants/${complaint.merchantId ?? ""}`}
                    className="text-brand hover:underline"
                  >
                    <bdi>{complaint.merchantName}</bdi>
                  </Link>
                ),
            },
            {
              label: t.recipient,
              value: complaint.recipientName === null ? null : <bdi>{complaint.recipientName}</bdi>,
            },
            {
              label: t.driver,
              value: complaint.driverName === null ? null : <bdi>{complaint.driverName}</bdi>,
            },
            { label: t.handler, value: <bdi>{complaint.assignedToName ?? t.nobody}</bdi> },
            { label: t.raisedAt, value: formatDateTime(complaint.createdAt, locale, tz) },
            {
              label: t.due,
              value:
                complaint.slaDueAt === null ? null : formatDateTime(complaint.slaDueAt, locale, tz),
            },
          ]}
        />
      </div>

      {complaint.resolution === null ? null : (
        <Panel title={t.outcome}>
          <p className="whitespace-pre-wrap">
            <bdi>{complaint.resolution}</bdi>
          </p>
          {complaint.codReversed ? (
            <p className="text-sm font-medium text-amber-800">{t.reversed}</p>
          ) : null}
        </Panel>
      )}

      {open && can(P.COMPLAINT_ASSIGN) ? (
        <Panel title={t.assign}>
          <div className="max-w-xl">
            <ActionForm
              action={assignComplaint}
              locale={locale}
              submit={t.assign}
              tone="quiet"
              hidden={{ complaintId: id }}
              inputs={[
                {
                  name: "assignedToUserId",
                  label: t.person,
                  kind: "select",
                  required: true,
                  options: handlers,
                  emptyLabel: t.choosePerson,
                  defaultValue: complaint.assignedToUserId ?? undefined,
                },
              ]}
            />
          </div>
        </Panel>
      ) : null}

      {open && can(P.COMPLAINT_RESOLVE) ? <Decision complaint={complaint} locale={locale} /> : null}

      <Panel title={t.history}>
        <ol className="space-y-4 border-s-2 border-slate-200 ps-4">
          {complaint.activity.map((entry) => (
            <Entry key={entry.id} entry={entry} locale={locale} timeZone={tz} />
          ))}
        </ol>
        {open ? (
          <div className="max-w-xl">
            <ActionForm
              // A new key for the next comment, or it would be taken for a repeat.
              key={complaint.activity.length}
              action={commentComplaint}
              locale={locale}
              submit={t.comment}
              tone="quiet"
              hidden={{ complaintId: id, requestKey: randomUUID() }}
              inputs={[
                {
                  name: "note",
                  label: t.comment,
                  kind: "textarea",
                  required: true,
                  maxLength: 2000,
                  hint: complaint.merchantId === null ? undefined : t.commentHintMerchant,
                },
              ]}
            />
          </div>
        ) : null}
      </Panel>
    </div>
  );
}

function Decision({ complaint, locale }: { complaint: ComplaintDetail; locale: Locale }) {
  const t = translate(COMPLAINTS, locale);
  const answer = {
    name: "resolution",
    label: t.outcome,
    kind: "textarea",
    required: true,
    maxLength: 4000,
    hint: t.outcomeHint,
  } as const;
  const hidden = { complaintId: complaint.id };
  return (
    <Panel title={t.decide}>
      <div className="space-y-3">
        <div className="flex flex-wrap gap-3">
          {complaint.status === "OPEN" ? (
            <ActionForm
              action={decideComplaint}
              locale={locale}
              submit={t.investigate}
              tone="quiet"
              hidden={{ ...hidden, status: "INVESTIGATING" }}
            />
          ) : null}
          {complaint.status === "ESCALATED" ? null : (
            <ActionForm
              action={decideComplaint}
              locale={locale}
              submit={t.escalate}
              tone="quiet"
              hidden={{ ...hidden, status: "ESCALATED" }}
            />
          )}
        </div>
        <Disclosure label={t.accept}>
          <div className="max-w-xl">
            <ActionForm
              action={decideComplaint}
              locale={locale}
              submit={t.accept}
              hidden={{ ...hidden, status: "RESOLVED" }}
              inputs={[
                answer,
                // Only a dispute about cash can move cash.
                ...(complaint.type === "COD_DISPUTE"
                  ? [
                      {
                        name: "reverseCod",
                        label: t.reverseNote,
                        kind: "checkboxes",
                        options: [{ value: "yes", label: t.reverseCod }],
                      } as const,
                    ]
                  : []),
              ]}
            />
          </div>
        </Disclosure>
        <Disclosure label={t.reject}>
          <div className="max-w-xl">
            <ActionForm
              action={decideComplaint}
              locale={locale}
              submit={t.reject}
              tone="danger"
              hidden={{ ...hidden, status: "REJECTED" }}
              inputs={[answer]}
            />
          </div>
        </Disclosure>
      </div>
    </Panel>
  );
}

function Entry({
  entry,
  locale,
  timeZone,
}: {
  entry: ComplaintEntry;
  locale: Locale;
  timeZone: string;
}) {
  const t = translate(COMPLAINTS, locale);
  const byKind: Readonly<Record<string, string>> = {
    MERCHANT: t.byMerchant,
    RECIPIENT: t.byRecipient,
    STAFF: t.bySystem,
  };
  return (
    <li className="space-y-1 text-sm">
      <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <bdi className="font-medium">{entry.actorName ?? byKind[entry.actorType]}</bdi>
        <span className="text-xs text-slate-500">
          {formatDateTime(entry.createdAt, locale, timeZone)}
        </span>
        {entry.toStatus === null ? null : (
          <StatusBadge kind="complaint" status={entry.toStatus} locale={locale} />
        )}
        {entry.kind === "ASSIGNED" ? (
          <span>
            {t.handedTo} <bdi>{entry.assignedToName ?? "—"}</bdi>
          </span>
        ) : null}
        {entry.kind === "REVERSAL_POSTED" ? <span>{t.reversed}</span> : null}
      </p>
      {entry.note === null ? null : (
        <p className="whitespace-pre-wrap text-slate-700">
          <bdi>{entry.note}</bdi>
        </p>
      )}
    </li>
  );
}
