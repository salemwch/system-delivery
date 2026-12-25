import Link from "next/link";
import { notFound } from "next/navigation";

import { ActionForm } from "@/components/action-form";
import { Difference } from "@/components/difference";
import {
  BackLink,
  DataTable,
  Disclosure,
  Facts,
  Money,
  PageHeader,
  Panel,
  StatCard,
  StatusBadge,
} from "@/components/ui";
import { orNotFound } from "@/lib/api";
import { timezone } from "@/lib/config";
import { translate } from "@/lib/copy";
import { confirmRemittance, disputeRemittance, resolveRemittance } from "@/lib/finance-actions";
import { FINANCE } from "@/lib/finance-copy";
import { fetchRemittance } from "@/lib/finance-queries";
import type { RemittanceDetail } from "@/lib/finance-queries";
import { formatDateTime } from "@/lib/format";
import { MESSAGES, toLocale } from "@/lib/i18n";
import type { Locale } from "@/lib/i18n";
import { P } from "@/lib/permissions";
import { hasPermission, requireSession } from "@/lib/session";

/** One handover: count it, dispute it, or settle the dispute. */
export default async function RemittancePage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale: raw, id } = await params;
  const locale = toLocale(raw);
  const messages = MESSAGES[locale];
  const t = translate(FINANCE, locale);

  const session = await requireSession(locale);
  if (!hasPermission(session, P.COD_REMIT_RECEIVE)) {
    notFound();
  }
  const handover = await orNotFound(fetchRemittance(id));
  const money = (minor: string) => (
    <Money
      minor={minor}
      currency={handover.currency}
      exponent={handover.currencyExponent}
      locale={locale}
    />
  );
  const at = (iso: string | null) =>
    iso === null ? null : formatDateTime(iso, locale, timezone());

  return (
    <div className="space-y-6">
      <BackLink href={`/${locale}/finance/remittances`} label={t.handovers} />
      <PageHeader title={`${t.handover} ${handover.code}`}>
        <StatusBadge kind="remittance" status={handover.status} locale={locale} />
      </PageHeader>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label={t.expected}
          value={money(handover.expectedAmountMinor)}
          hint={`${String(handover.shipmentCount)} ${t.parcels}`}
        />
        <StatCard
          label={t.declared}
          value={money(handover.declaredAmountMinor)}
          tone={
            handover.declaredAmountMinor === handover.expectedAmountMinor ? "plain" : "attention"
          }
        />
        {handover.countedAmountMinor === null ? null : (
          <>
            <StatCard label={t.counted} value={money(handover.countedAmountMinor)} />
            <StatCard
              label={t.difference}
              value={
                <Difference
                  minor={handover.varianceMinor}
                  direction={handover.varianceDirection}
                  currency={handover.currency}
                  exponent={handover.currencyExponent}
                  locale={locale}
                  none={t.noDifference}
                />
              }
              tone={handover.varianceDirection === null ? "plain" : "attention"}
            />
          </>
        )}
      </div>

      <Panel title={messages.details}>
        <Facts
          items={[
            {
              label: t.driver,
              value: (
                <Link
                  href={`/${locale}/finance/cash/${handover.driverId}`}
                  className="text-brand hover:underline"
                >
                  {handover.driverName ?? handover.driverCode ?? "—"}
                </Link>
              ),
            },
            { label: t.hub, value: handover.hubName },
            { label: t.handedOverAt, value: at(handover.submittedAt) },
            { label: t.countedBy, value: handover.receivedByName },
            {
              label: t.last30Days,
              value:
                handover.recentVariances.count === 0
                  ? null
                  : `${String(handover.recentVariances.count)} ${t.countsWithDifference}`,
            },
            { label: t.driverNote, value: handover.notes },
            { label: t.differenceReason, value: handover.varianceReason },
            { label: t.decision, value: handover.resolution },
          ]}
        />
      </Panel>

      <Decide
        handover={handover}
        locale={locale}
        canResolve={hasPermission(session, P.LEDGER_ADJUST)}
      />

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-slate-900">
          {t.coveredParcels} ({handover.shipments.length})
        </h2>
        <DataTable headers={[t.trackingNumber, t.collectedAt, t.expected]}>
          {handover.shipments.map((parcel) => (
            <tr key={parcel.shipmentId} className="hover:bg-slate-50">
              <td className="px-4 py-3">
                <Link
                  href={`/${locale}/shipments/${parcel.shipmentId}`}
                  className="ltr-isolate font-mono text-sm text-brand hover:underline"
                >
                  {parcel.trackingNumber ?? "—"}
                </Link>
              </td>
              <td className="px-4 py-3 text-sm text-slate-600">{at(parcel.collectedAt)}</td>
              <td className="px-4 py-3 text-sm font-semibold">
                <span className={parcel.reversed ? "text-slate-400 line-through" : undefined}>
                  {money(parcel.amountMinor)}
                </span>
                {parcel.reversed ? (
                  <span className="ms-2 text-xs font-medium text-slate-500">{t.reversed}</span>
                ) : null}
              </td>
            </tr>
          ))}
        </DataTable>
      </section>
    </div>
  );
}

/** What can still be done, by status. A finished handover offers nothing. */
function Decide({
  handover,
  locale,
  canResolve,
}: {
  handover: RemittanceDetail;
  locale: Locale;
  canResolve: boolean;
}) {
  const t = translate(FINANCE, locale);
  const hidden = { remittanceId: handover.id, exponent: String(handover.currencyExponent) };
  const counted = {
    name: "counted",
    label: `${t.amountCounted} (${handover.currency})`,
    kind: "amount",
    required: true,
  } as const;

  if (handover.status === "SUBMITTED") {
    return (
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Panel title={t.countTheCash}>
          {/* Left empty on purpose: a prefilled amount gets confirmed without counting. */}
          <ActionForm
            action={confirmRemittance}
            locale={locale}
            submit={t.confirmCount}
            note={t.confirmWarning}
            hidden={hidden}
            inputs={[
              { ...counted, hint: t.amountCountedHint },
              {
                name: "varianceReason",
                label: t.differenceReason,
                hint: t.differenceReasonHint,
                kind: "textarea",
                maxLength: 2000,
              },
            ]}
          />
        </Panel>
        <Disclosure label={t.dispute}>
          <Panel title={t.dispute} hint={t.disputeHint}>
            <ActionForm
              action={disputeRemittance}
              locale={locale}
              submit={t.dispute}
              tone="danger"
              hidden={hidden}
              inputs={[
                {
                  name: "reason",
                  label: t.reason,
                  kind: "textarea",
                  required: true,
                  maxLength: 2000,
                },
                { ...counted, required: false },
              ]}
            />
          </Panel>
        </Disclosure>
      </div>
    );
  }

  if (handover.status === "DISPUTED") {
    return (
      <Panel title={t.resolve} hint={canResolve ? t.resolveHint : t.waitingForFinance}>
        {canResolve ? (
          <div className="max-w-xl">
            <ActionForm
              action={resolveRemittance}
              locale={locale}
              submit={t.resolve}
              note={t.confirmWarning}
              hidden={hidden}
              inputs={[
                counted,
                {
                  name: "resolution",
                  label: t.decision,
                  kind: "textarea",
                  required: true,
                  maxLength: 2000,
                },
              ]}
            />
          </div>
        ) : null}
      </Panel>
    );
  }

  return null;
}
