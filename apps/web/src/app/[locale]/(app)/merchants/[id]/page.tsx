import { randomUUID } from "node:crypto";

import Link from "next/link";

import { ActionForm } from "@/components/action-form";
import { AccountManagerForm } from "@/components/account-manager-form";
import type { CommercialOption } from "@/components/account-manager-form";
import { PickupAddressForm } from "@/components/pickup-address-form";
import { Remarks } from "@/components/remarks";
import { timezone } from "@/lib/config";
import { createPortalLogin } from "@/lib/merchant-actions";
import { requestPickup } from "@/lib/pickup-actions";
import { PICKUPS } from "@/lib/pickup-copy";
import { nextWorkingWindow } from "@/lib/pickup-window";
import { BackLink, PageHeader, StatCard, StatusBadge } from "@/components/ui";
import { translate } from "@/lib/copy";
import { formatMoney, formatRate } from "@/lib/format";
import { MESSAGES, toLocale } from "@/lib/i18n";
import type { Locale } from "@/lib/i18n";
import { P } from "@/lib/permissions";
import { hasPermission, requireSession } from "@/lib/session";
import { fetchCommercials, fetchMerchant, fetchMerchantStats, fetchWeekend } from "@/lib/queries";
import type { MerchantDetail, MerchantStats } from "@/lib/queries";

/**
 * One *expéditeur*: who they are, how their parcels are doing, and the two
 * actions that finish an onboarding — their portal login, and (for an OWNER)
 * which commercial owns the account.
 *
 * A commercial reaching a merchant outside their portfolio gets a 404 from the
 * API, because RLS never returns the row (invariant I25). Nothing on this page
 * needs to know that.
 */
export default async function MerchantDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<{ created?: string }>;
}) {
  const { locale: raw, id } = await params;
  const locale = toLocale(raw);
  const messages = MESSAGES[locale];
  const pickup = translate(PICKUPS, locale);
  const query = await searchParams;

  const session = await requireSession(locale);
  const canAssign = hasPermission(session, P.MERCHANT_ASSIGN_MANAGER);

  const [merchant, stats, commercials, weekend] = await Promise.all([
    fetchMerchant(id),
    fetchMerchantStats(id),
    // Only an OWNER can reassign, so only an OWNER pays for the user lookup.
    canAssign ? fetchCommercials() : Promise.resolve({ data: [], cursor: null }),
    fetchWeekend(),
  ]);

  const defaultWindow = nextWorkingWindow(timezone(), weekend);

  const options: CommercialOption[] = commercials.data.map((c) => ({
    id: c.id,
    label: c.fullName === "" ? c.email : `${c.fullName} (${c.email})`,
  }));

  return (
    <div className="space-y-6">
      <BackLink href={`/${locale}/merchants`} label={messages.merchants} />

      {query.created === "1" ? (
        <p className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-900">
          {messages.newMerchant} — {merchant.name}
        </p>
      ) : null}

      <PageHeader title={merchant.name}>
        <div className="flex items-center gap-3">
          {hasPermission(session, P.SHIPMENT_CREATE) ? (
            <Link
              href={`/${locale}/merchants/${merchant.id}/import`}
              className="inline-flex min-h-9 items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 transition hover:bg-slate-50"
            >
              {messages.importShipments}
            </Link>
          ) : null}
          <StatusBadge kind="account" status={merchant.status} locale={locale} />
        </div>
      </PageHeader>

      <Identity merchant={merchant} locale={locale} />

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">{messages.performance}</h2>
        <Performance stats={stats} locale={locale} />
      </section>

      {/*
        Only offered when an address exists — the command requires one, so a
        form that could only fail is worse than no form. When it is missing the
        pickup-address section below says so explicitly.
      */}
      {hasPermission(session, P.PICKUP_CREATE) && merchant.defaultPickupAddressId !== null ? (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">{pickup.request}</h2>
          <div className="max-w-3xl">
            <ActionForm
              action={requestPickup}
              locale={locale}
              submit={pickup.request}
              columns={2}
              hidden={{
                requestKey: randomUUID(),
                merchantId: merchant.id,
                pickupAddressId: merchant.defaultPickupAddressId,
              }}
              inputs={[
                {
                  name: "from",
                  label: pickup.from,
                  kind: "datetime-local",
                  required: true,
                  defaultValue: defaultWindow.from,
                },
                {
                  name: "to",
                  label: pickup.to,
                  kind: "datetime-local",
                  required: true,
                  defaultValue: defaultWindow.to,
                },
                {
                  name: "contactName",
                  label: pickup.contactName,
                  required: true,
                  maxLength: 200,
                  defaultValue: merchant.contactName ?? merchant.name,
                },
                {
                  name: "contactPhone",
                  label: pickup.contactPhone,
                  kind: "tel",
                  required: true,
                  hint: messages.phoneHint,
                  defaultValue: merchant.contactPhone ?? undefined,
                },
                { name: "notes", label: pickup.notes, kind: "textarea", maxLength: 2000 },
              ]}
            />
          </div>
        </section>
      ) : null}

      {hasPermission(session, P.MERCHANT_UPDATE) ? (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">{messages.pickupAddress}</h2>
          <PickupAddressForm
            merchantId={merchant.id}
            hasAddress={merchant.defaultPickupAddressId !== null}
            locale={locale}
          />
        </section>
      ) : null}

      {hasPermission(session, P.MERCHANT_ONBOARD) ? (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">{messages.portalLogin}</h2>
          <div className="max-w-xl">
            <ActionForm
              action={createPortalLogin}
              locale={locale}
              submit={messages.createPortalLogin}
              hidden={{ merchantId: merchant.id }}
              inputs={[
                { name: "fullName", label: messages.fullName, required: true, maxLength: 200 },
                {
                  name: "email",
                  label: messages.email,
                  kind: "email",
                  required: true,
                  maxLength: 254,
                },
                {
                  name: "phone",
                  label: messages.phone,
                  kind: "tel",
                  hint: messages.phoneHint,
                },
              ]}
            />
          </div>
        </section>
      ) : null}

      {canAssign ? (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">{messages.accountManager}</h2>
          <AccountManagerForm
            merchantId={merchant.id}
            current={merchant.accountManagerId}
            commercials={options}
            locale={locale}
          />
        </section>
      ) : null}

      <Remarks subjectType="MERCHANT" subjectId={id} session={session} locale={locale} />
    </div>
  );
}

function Identity({ merchant, locale }: { merchant: MerchantDetail; locale: Locale }) {
  const messages = MESSAGES[locale];
  const rows: readonly { readonly label: string; readonly value: string }[] = [
    { label: messages.merchantCode, value: merchant.code ?? "—" },
    { label: messages.contactName, value: merchant.contactName ?? "—" },
    { label: messages.contactPhone, value: merchant.contactPhone ?? "—" },
    { label: messages.contactEmail, value: merchant.contactEmail ?? "—" },
    {
      label: messages.accountManager,
      value: merchant.accountManagerId === null ? messages.houseManaged : merchant.accountManagerId,
    },
  ];

  return (
    <dl className="grid gap-4 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-3">
      {rows.map((row) => (
        <div key={row.label}>
          <dt className="text-xs font-medium text-slate-500 uppercase tracking-wider">
            {row.label}
          </dt>
          <dd className="mt-1 ltr-isolate text-sm text-slate-900">{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Performance({ stats, locale }: { stats: MerchantStats; locale: Locale }) {
  const messages = MESSAGES[locale];
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label={messages.totalShipments} value={String(stats.totalShipments)} />
        <StatCard label={messages.deliveryRate} value={formatRate(stats.deliveryRate, locale)} />
        {stats.deliveredCodMinor === null ? null : (
          <StatCard
            label={messages.codCollected}
            // A decimal string of minor units: BigInt, never Number, or it rounds.
            value={`${formatMoney(BigInt(stats.deliveredCodMinor), stats.currencyExponent, locale)} ${stats.currency}`}
            tone="money"
          />
        )}
        <StatCard label={messages.avgAttempts} value={stats.avgAttemptsPerDelivery.toFixed(2)} />
      </div>

      {stats.byStatus.length === 0 ? null : (
        <ul className="flex flex-wrap gap-2">
          {stats.byStatus.map((s) => (
            <li key={s.status} className="flex items-center gap-2">
              <StatusBadge kind="shipment" status={s.status} locale={locale} />
              <span className="text-sm tabular-nums text-slate-600">{s.count}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
