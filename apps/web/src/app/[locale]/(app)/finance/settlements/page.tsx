import Link from "next/link";
import { notFound } from "next/navigation";

import { ActionForm } from "@/components/action-form";
import {
  BackLink,
  DataTable,
  Disclosure,
  EmptyState,
  Money,
  NextPage,
  PageHeader,
  StatusBadge,
  Tabs,
} from "@/components/ui";
import { timezone } from "@/lib/config";
import { translate } from "@/lib/copy";
import { dayIn } from "@/lib/dates";
import { draftSettlement } from "@/lib/finance-actions";
import { FINANCE } from "@/lib/finance-copy";
import { fetchEligibleMerchants, fetchSettlements } from "@/lib/finance-queries";
import { MESSAGES, toLocale } from "@/lib/i18n";
import type { Locale } from "@/lib/i18n";
import { labelOf } from "@/lib/labels";
import { P } from "@/lib/permissions";
import { hasPermission, requireSession } from "@/lib/session";

const STATUSES = ["DRAFT", "APPROVED", "PAID", "CANCELLED"] as const;

/** Paying merchants what drivers collected for them: who is owed, then each payment's progress. */
export default async function SettlementsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ cursor?: string; status?: string }>;
}) {
  const { locale: raw } = await params;
  const locale = toLocale(raw);
  const messages = MESSAGES[locale];
  const t = translate(FINANCE, locale);
  const query = await searchParams;

  const session = await requireSession(locale);
  if (!hasPermission(session, P.SETTLEMENT_READ)) {
    notFound();
  }
  const canDraft = hasPermission(session, P.SETTLEMENT_DRAFT);
  const status = STATUSES.find((tab) => tab === query.status) ?? (canDraft ? null : "DRAFT");
  const base = `/${locale}/finance/settlements`;

  return (
    <div className="space-y-4">
      <BackLink href={`/${locale}/finance`} label={messages.finance} />
      <PageHeader title={t.settlements} />

      <Tabs
        tabs={[
          ...(canDraft ? [{ label: t.toPay, href: base, active: status === null }] : []),
          ...STATUSES.map((tab) => ({
            label: labelOf("settlement", tab, locale),
            href: `${base}?status=${tab}`,
            active: tab === status,
          })),
        ]}
      />

      {status === null ? (
        <ToPay cursor={query.cursor} base={base} locale={locale} />
      ) : (
        <Settlements status={status} cursor={query.cursor} base={base} locale={locale} />
      )}
    </div>
  );
}

async function ToPay({
  cursor,
  base,
  locale,
}: {
  cursor: string | undefined;
  base: string;
  locale: Locale;
}) {
  const t = translate(FINANCE, locale);
  const result = await fetchEligibleMerchants(cursor);
  if (result.data.length === 0) {
    return <EmptyState>{t.nothingToPay}</EmptyState>;
  }
  const { currency, currencyExponent: exponent } = result;
  const today = dayIn(timezone());
  const money = (minor: string) => (
    <Money minor={minor} currency={currency} exponent={exponent} locale={locale} />
  );

  return (
    <>
      <DataTable headers={[t.merchant, t.readyToPay, t.awaitingHandover, t.toRecover, t.since, ""]}>
        {result.data.map((row) => (
          <tr key={row.merchantId} className="align-top hover:bg-slate-50">
            <td className="px-4 py-3 text-sm font-medium">{row.merchantName}</td>
            <td className="px-4 py-3 text-sm font-semibold">
              {money(row.settleableMinor)}
              <span className="mt-1 block text-xs font-normal text-slate-500">
                {row.settleableCount} {t.parcels}
              </span>
            </td>
            <td className="px-4 py-3 text-sm text-slate-600">
              {row.awaitingCount === 0 ? "—" : money(row.awaitingMinor)}
            </td>
            <td className="px-4 py-3 text-sm">
              {row.recoverableMinor === "0" ? "—" : money(row.recoverableMinor)}
            </td>
            <td className="px-4 py-3 text-sm text-slate-600">
              <span className="ltr-isolate">{row.oldestDay ?? "—"}</span>
            </td>
            <td className="px-4 py-3">
              {row.settleableCount === 0 ? null : (
                <Disclosure label={t.prepare}>
                  <ActionForm
                    action={draftSettlement}
                    locale={locale}
                    submit={t.prepareSettlement}
                    columns={2}
                    hidden={{ merchantId: row.merchantId, currency, exponent: String(exponent) }}
                    inputs={[
                      {
                        name: "periodFrom",
                        label: t.periodFrom,
                        kind: "date",
                        required: true,
                        max: today,
                        defaultValue: row.oldestDay ?? today,
                      },
                      {
                        name: "periodTo",
                        label: t.periodTo,
                        kind: "date",
                        required: true,
                        max: today,
                        defaultValue: today,
                      },
                      {
                        name: "deliveryFees",
                        label: `${t.deliveryFees} (${currency})`,
                        hint: t.deliveryFeesHint,
                        kind: "amount",
                      },
                    ]}
                  />
                </Disclosure>
              )}
            </td>
          </tr>
        ))}
      </DataTable>
      <NextPage cursor={result.cursor} base={base} locale={locale} />
    </>
  );
}

async function Settlements({
  status,
  cursor,
  base,
  locale,
}: {
  status: string;
  cursor: string | undefined;
  base: string;
  locale: Locale;
}) {
  const t = translate(FINANCE, locale);
  const messages = MESSAGES[locale];
  const result = await fetchSettlements(cursor, { status });
  if (result.data.length === 0) {
    return <EmptyState>{t.noSettlements}</EmptyState>;
  }

  return (
    <>
      <DataTable headers={[messages.reference, t.merchant, t.period, t.netToPay, messages.status]}>
        {result.data.map((row) => (
          <tr key={row.id} className="hover:bg-slate-50">
            <td className="px-4 py-3">
              <Link
                href={`${base}/${row.id}`}
                className="ltr-isolate font-mono text-sm text-brand hover:underline"
              >
                {row.code}
              </Link>
            </td>
            <td className="px-4 py-3 text-sm font-medium">{row.merchantName ?? "—"}</td>
            <td className="px-4 py-3 text-sm text-slate-600">
              <span className="ltr-isolate">
                {row.periodFrom} → {row.periodTo}
              </span>
            </td>
            <td className="px-4 py-3 text-sm font-semibold">
              <Money
                minor={row.netPayableMinor}
                currency={row.currency}
                exponent={row.currencyExponent}
                locale={locale}
              />
            </td>
            <td className="px-4 py-3">
              <StatusBadge kind="settlement" status={row.status} locale={locale} />
            </td>
          </tr>
        ))}
      </DataTable>
      <NextPage cursor={result.cursor} base={base} query={{ status }} locale={locale} />
    </>
  );
}
