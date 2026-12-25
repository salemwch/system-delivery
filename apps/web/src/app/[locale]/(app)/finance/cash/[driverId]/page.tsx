import { randomUUID } from "node:crypto";

import Link from "next/link";
import { notFound } from "next/navigation";

import { ActionForm } from "@/components/action-form";
import { Difference, carriedDirection } from "@/components/difference";
import {
  BackLink,
  DataTable,
  Disclosure,
  EmptyState,
  Money,
  PageHeader,
  Panel,
  StatCard,
} from "@/components/ui";
import { orNotFound } from "@/lib/api";
import { timezone } from "@/lib/config";
import { translate } from "@/lib/copy";
import { adjustDriverCash, submitRemittance } from "@/lib/finance-actions";
import { FINANCE } from "@/lib/finance-copy";
import { fetchDriverCash } from "@/lib/finance-queries";
import { formatDateTime } from "@/lib/format";
import { toLocale } from "@/lib/i18n";
import { toDecimal } from "@/lib/minor-units";
import { P } from "@/lib/permissions";
import { fetchHubs } from "@/lib/queries";
import { hasPermission, requireSession } from "@/lib/session";

/** One driver's account with the courier: what they owe, for which parcels, and what is unexplained. */
export default async function DriverCashPage({
  params,
}: {
  params: Promise<{ locale: string; driverId: string }>;
}) {
  const { locale: raw, driverId } = await params;
  const locale = toLocale(raw);
  const t = translate(FINANCE, locale);

  const session = await requireSession(locale);
  if (!hasPermission(session, P.COD_REMIT_RECEIVE)) {
    notFound();
  }
  const canHandOver = hasPermission(session, P.COD_COLLECT);
  const canAdjust = hasPermission(session, P.LEDGER_ADJUST);

  const [cash, hubs] = await Promise.all([
    orNotFound(fetchDriverCash(driverId)),
    canHandOver ? fetchHubs() : Promise.resolve({ data: [] }),
  ]);
  const { currency, currencyExponent: exponent } = cash.balance;
  const direction = carriedDirection(cash.carriedMinor);
  const owed = BigInt(cash.balance.amountMinor) - BigInt(cash.pendingMinor);
  const carried = BigInt(cash.carriedMinor);
  const money = (minor: string) => (
    <Money minor={minor} currency={currency} exponent={exponent} locale={locale} />
  );
  // One key per rendering of the page: a double click is one entry, and the page
  // that comes back after a command carries a new one.
  const shared = { driverId, currency, exponent: String(exponent) };

  return (
    <div className="space-y-6">
      <BackLink
        href={
          hasPermission(session, P.LEDGER_READ)
            ? `/${locale}/finance/cash`
            : `/${locale}/finance/remittances`
        }
        label={hasPermission(session, P.LEDGER_READ) ? t.cashInField : t.handovers}
      />
      <PageHeader title={`${t.driverCash}: ${cash.fullName}`}>
        <span className="ltr-isolate font-mono text-sm text-slate-500">{cash.employeeCode}</span>
      </PageHeader>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label={t.owesTheHub}
          value={money(cash.balance.amountMinor)}
          hint={cash.remittanceOverdue ? t.overdue : undefined}
          tone={cash.remittanceOverdue ? "attention" : "money"}
        />
        <StatCard label={t.waitingCount} value={money(cash.pendingMinor)} />
        <StatCard
          label={t.carried}
          value={
            <Difference
              minor={cash.carriedMinor}
              direction={direction}
              currency={currency}
              exponent={exponent}
              locale={locale}
              none={t.noDifference}
            />
          }
        />
      </div>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-slate-900">
          {t.notHandedOver} ({cash.unremittedCount})
        </h2>
        {cash.unremittedCollections.length === 0 ? (
          <EmptyState>{t.nothingToHandOver}</EmptyState>
        ) : (
          <DataTable headers={[t.trackingNumber, t.collectedAt, t.expected]}>
            {cash.unremittedCollections.map((parcel) => (
              <tr key={parcel.shipmentId} className="hover:bg-slate-50">
                <td className="px-4 py-3">
                  <Link
                    href={`/${locale}/shipments/${parcel.shipmentId}`}
                    className="ltr-isolate font-mono text-sm text-brand hover:underline"
                  >
                    {parcel.trackingNumber ?? "—"}
                  </Link>
                </td>
                <td className="px-4 py-3 text-sm text-slate-600">
                  {formatDateTime(parcel.collectedAt, locale, timezone())}
                </td>
                <td className="px-4 py-3 text-sm font-semibold">{money(parcel.amountMinor)}</td>
              </tr>
            ))}
          </DataTable>
        )}
      </section>

      {canHandOver && owed > 0n && hubs.data.length > 0 ? (
        <Disclosure label={t.recordHandover}>
          <div className="max-w-xl">
            <Panel title={t.recordHandover} hint={t.recordHandoverHint}>
              <ActionForm
                action={submitRemittance}
                locale={locale}
                submit={t.recordHandover}
                hidden={{ ...shared, idempotencyKey: randomUUID() }}
                inputs={[
                  {
                    name: "hubId",
                    label: t.hub,
                    kind: "select",
                    required: true,
                    options: hubs.data.map((hub) => ({ value: hub.id, label: hub.name })),
                  },
                  {
                    name: "declared",
                    label: `${t.amountHandedOver} (${currency})`,
                    kind: "amount",
                    required: true,
                    defaultValue: toDecimal(owed, exponent),
                  },
                  {
                    name: "notes",
                    label: t.explanation,
                    hint: t.explanationHint,
                    kind: "textarea",
                    maxLength: 2000,
                  },
                ]}
              />
            </Panel>
          </div>
        </Disclosure>
      ) : null}

      {canAdjust && direction !== null ? (
        <Disclosure label={t.writeOff}>
          <div className="max-w-xl">
            <Panel
              title={t.writeOff}
              hint={direction === "SHORTAGE" ? t.writeOffShortageHint : t.writeOffSurplusHint}
            >
              <ActionForm
                action={adjustDriverCash}
                locale={locale}
                submit={t.writeOff}
                tone="danger"
                hidden={{ ...shared, direction, idempotencyKey: randomUUID() }}
                inputs={[
                  {
                    name: "amount",
                    label: `${t.difference} (${currency})`,
                    kind: "amount",
                    required: true,
                    defaultValue: toDecimal(carried < 0n ? -carried : carried, exponent),
                  },
                  {
                    name: "reason",
                    label: t.reason,
                    kind: "textarea",
                    required: true,
                    maxLength: 2000,
                  },
                ]}
              />
            </Panel>
          </div>
        </Disclosure>
      ) : null}
    </div>
  );
}
