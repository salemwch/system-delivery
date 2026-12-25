import Link from "next/link";
import { notFound } from "next/navigation";

import { ActionForm } from "@/components/action-form";
import {
  BackLink,
  DataTable,
  Disclosure,
  Facts,
  Money,
  NextPage,
  PageHeader,
  Panel,
  StatCard,
  StatusBadge,
} from "@/components/ui";
import { orNotFound } from "@/lib/api";
import { timezone } from "@/lib/config";
import { translate } from "@/lib/copy";
import { approveSettlement, cancelSettlement, markSettlementPaid } from "@/lib/finance-actions";
import { FINANCE } from "@/lib/finance-copy";
import { fetchSettlement, fetchSettlementLines } from "@/lib/finance-queries";
import { formatDateTime } from "@/lib/format";
import { MESSAGES, toLocale } from "@/lib/i18n";
import { labelOf, optionsOf } from "@/lib/labels";
import { P } from "@/lib/permissions";
import { hasPermission, requireSession } from "@/lib/session";

/** One payment to a merchant: prepared, approved by someone else, paid. */
export default async function SettlementPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<{ cursor?: string }>;
}) {
  const { locale: raw, id } = await params;
  const locale = toLocale(raw);
  const messages = MESSAGES[locale];
  const t = translate(FINANCE, locale);
  const { cursor } = await searchParams;

  const session = await requireSession(locale);
  if (!hasPermission(session, P.SETTLEMENT_READ)) {
    notFound();
  }
  const [settlement, lines] = await orNotFound(
    Promise.all([fetchSettlement(id), fetchSettlementLines(id, cursor)]),
  );

  const { status } = settlement;
  const isAuthor = settlement.createdByUserId === session.userId;
  const canApprove = status === "DRAFT" && hasPermission(session, P.SETTLEMENT_APPROVE);
  const canPay = status === "APPROVED" && hasPermission(session, P.SETTLEMENT_MARK_PAID);
  const canCancel =
    (status === "DRAFT" || status === "APPROVED") && hasPermission(session, P.SETTLEMENT_DRAFT);
  const base = `/${locale}/finance/settlements`;
  const money = (minor: string) => (
    <Money
      minor={minor}
      currency={settlement.currency}
      exponent={settlement.currencyExponent}
      locale={locale}
    />
  );
  const by = (name: string | null, iso: string | null) =>
    name === null && iso === null
      ? null
      : [name, iso === null ? null : formatDateTime(iso, locale, timezone())]
          .filter((part) => part !== null)
          .join(" · ");
  const hidden = { settlementId: settlement.id };

  return (
    <div className="space-y-6">
      <BackLink href={base} label={t.settlements} />
      <PageHeader title={`${t.settlement} ${settlement.code}`}>
        <StatusBadge kind="settlement" status={status} locale={locale} />
      </PageHeader>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label={t.grossCollected}
          value={money(settlement.grossCodAmountMinor)}
          hint={`${String(settlement.shipmentCount)} ${t.parcels}`}
        />
        <StatCard label={t.deliveryFees} value={money(settlement.deliveryFeesMinor)} />
        {settlement.adjustmentsMinor === "0" ? null : (
          <StatCard label={t.adjustments} value={money(settlement.adjustmentsMinor)} />
        )}
        <StatCard label={t.netToPay} value={money(settlement.netPayableMinor)} tone="money" />
      </div>

      <Panel title={messages.details}>
        <Facts
          items={[
            { label: t.merchant, value: settlement.merchantName },
            {
              label: t.period,
              value: (
                <span className="ltr-isolate">
                  {settlement.periodFrom} → {settlement.periodTo}
                </span>
              ),
            },
            { label: t.preparedBy, value: by(settlement.createdByName, settlement.createdAt) },
            { label: t.approvedBy, value: by(settlement.approvedByName, settlement.approvedAt) },
            { label: t.paidOn, value: by(null, settlement.paidAt) },
            {
              label: t.paymentMethod,
              value:
                settlement.paymentMethod === null
                  ? null
                  : labelOf("paymentMethod", settlement.paymentMethod, locale),
            },
            { label: t.paymentReference, value: settlement.paymentReference },
          ]}
        />
        {status === "PAID" ? (
          <a
            href={`/${locale}/notes/payment/${settlement.id}`}
            target="_blank"
            rel="noreferrer"
            className="inline-block text-sm font-medium text-brand hover:underline"
          >
            {t.printNote}
          </a>
        ) : null}
      </Panel>

      {canApprove ? (
        isAuthor ? (
          <p className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            {t.approveByOther}
          </p>
        ) : (
          <ActionForm
            action={approveSettlement}
            locale={locale}
            submit={t.approve}
            hidden={hidden}
          />
        )
      ) : null}

      {canPay ? (
        <div className="max-w-xl">
          <Panel title={t.markPaid}>
            <ActionForm
              action={markSettlementPaid}
              locale={locale}
              submit={t.markPaid}
              note={t.markPaidWarning}
              hidden={hidden}
              inputs={[
                {
                  name: "paymentMethod",
                  label: t.paymentMethod,
                  kind: "select",
                  required: true,
                  options: optionsOf("paymentMethod", locale),
                },
                {
                  name: "paymentReference",
                  label: t.paymentReference,
                  hint: t.paymentReferenceHint,
                  kind: "code",
                  maxLength: 200,
                },
              ]}
            />
          </Panel>
        </div>
      ) : null}

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-slate-900">
          {t.coveredParcels} ({settlement.shipmentCount})
        </h2>
        <DataTable headers={[t.trackingNumber, t.collectedAt, messages.amount]}>
          {lines.data.map((line) => (
            <tr key={`${line.shipmentId}-${String(line.recovered)}`} className="hover:bg-slate-50">
              <td className="px-4 py-3">
                <Link
                  href={`/${locale}/shipments/${line.shipmentId}`}
                  className="ltr-isolate font-mono text-sm text-brand hover:underline"
                >
                  {line.trackingNumber ?? "—"}
                </Link>
                {line.recovered ? (
                  <span className="ms-2 rounded-full bg-amber-50 px-2 py-1 text-xs font-medium text-amber-900">
                    {t.recovered}
                  </span>
                ) : null}
              </td>
              <td className="px-4 py-3 text-sm text-slate-600">
                {line.collectedAt === null
                  ? "—"
                  : formatDateTime(line.collectedAt, locale, timezone())}
              </td>
              <td className="px-4 py-3 text-sm font-semibold">{money(line.amountMinor)}</td>
            </tr>
          ))}
        </DataTable>
        <NextPage cursor={lines.cursor} base={`${base}/${settlement.id}`} locale={locale} />
      </section>

      {canCancel ? (
        <Disclosure label={t.cancelSettlement}>
          <ActionForm
            action={cancelSettlement}
            locale={locale}
            submit={t.cancelSettlement}
            tone="danger"
            note={t.cancelSettlementHint}
            hidden={hidden}
          />
        </Disclosure>
      ) : null}
    </div>
  );
}
