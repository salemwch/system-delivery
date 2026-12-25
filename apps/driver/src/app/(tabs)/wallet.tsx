import { LinearGradient } from "expo-linear-gradient";
import { router, useFocusEffect } from "expo-router";
import { useCallback } from "react";
import { StyleSheet, Text, View } from "react-native";

import { handoverState, inPocket, unsentCash } from "../../core/cash";
import type { HandoverState, MyCash } from "../../core/cash";
import { fill } from "../../core/i18n";
import { collectedParcels } from "../../core/manifest";
import { formatMoney, isZero } from "../../core/money";
import { refreshCash, useField } from "../../services/field";
import { clock, shortDate } from "../../ui/format";
import { useI18n } from "../../ui/i18n-context";
import {
  Banner,
  Button,
  Card,
  EmptyState,
  Icon,
  ListRow,
  Screen,
  SectionTitle,
} from "../../ui/kit";
import type { IconName } from "../../ui/kit";
import { colors, radius, space, type } from "../../ui/theme";

/**
 * The cash in the driver's pocket: what the ledger says they hold, plus the
 * deliveries this phone has not sent yet. Amounts are to the millime; nothing is
 * rounded.
 */
export default function Wallet() {
  const { t, locale } = useI18n();
  const field = useField();
  const { cash } = field;

  useFocusEffect(
    useCallback(() => {
      void refreshCash();
    }, []),
  );

  const unsent = unsentCash(collectedParcels(field.todayManifests, field.pending));
  const pocket = inPocket(cash, unsent);
  if (cash === null || pocket === null) {
    return (
      <Screen>
        <Text style={type.title}>{t.walletTitle}</Text>
        <EmptyState icon="cloud-off-outline" title={t.cashUnknown} />
      </Screen>
    );
  }

  const money = (amountMinor: string) => formatMoney({ ...cash.toHandOver, amountMinor }, locale);
  const carried = BigInt(cash.carriedMinor);
  const nothing = unsent.length === 0 && cash.unremittedCollections.length === 0;

  return (
    <Screen
      {...(isZero(pocket)
        ? {}
        : {
            footer: (
              <Button
                label={t.handOver}
                icon="bank-transfer-in"
                variant="cash"
                onPress={() => router.push("/handover")}
              />
            ),
          })}
    >
      <Text style={type.title}>{t.walletTitle}</Text>
      {cash.remittanceOverdue ? (
        <Banner tone="danger" icon="clock-alert-outline" text={t.cashOverdue} />
      ) : null}
      <LinearGradient
        colors={["#B45309", "#92400E"]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={wl.hero}
      >
        <View style={wl.heroTop}>
          <Text style={wl.heroLabel}>{t.toHandOver.toUpperCase()}</Text>
          <Icon name="cash-multiple" color="rgba(255,255,255,0.9)" size={28} />
        </View>
        <Text style={wl.heroAmount}>{formatMoney(pocket, locale)}</Text>
        <View style={wl.heroRow}>
          {cash.pendingMinor === "0" ? null : (
            <Figure label={t.waitingCount} value={money(cash.pendingMinor)} />
          )}
          {carried === 0n ? null : (
            <Figure
              label={carried > 0n ? t.carriedShort : t.carriedOver}
              value={money((carried > 0n ? carried : -carried).toString())}
            />
          )}
        </View>
      </LinearGradient>

      <SectionTitle>{t.collectedParcels}</SectionTitle>
      {nothing ? (
        <EmptyState icon="cash-remove" title={t.walletEmpty} />
      ) : (
        <Card>
          {unsent.map((parcel) => (
            <ParcelRow
              key={parcel.shipment.shipmentId}
              title={parcel.shipment.trackingNumber}
              subtitle={t.unsentCash}
              icon="cloud-upload-outline"
              tone={colors.warning}
              amount={formatMoney(parcel.shipment.cod, locale)}
            />
          ))}
          {cash.unremittedCollections.map((parcel) => (
            <ParcelRow
              key={parcel.shipmentId}
              title={parcel.trackingNumber ?? "—"}
              subtitle={`${shortDate(parcel.collectedAt, locale)} · ${clock(parcel.collectedAt, locale)}`}
              icon="check"
              tone={colors.success}
              amount={money(parcel.amountMinor)}
            />
          ))}
        </Card>
      )}

      {cash.handovers.length === 0 ? null : (
        <>
          <SectionTitle>{t.myHandovers}</SectionTitle>
          <Card>
            {cash.handovers.map((handover) => (
              <HandoverRow key={handover.id} handover={handover} money={money} />
            ))}
          </Card>
        </>
      )}
    </Screen>
  );
}

const HANDOVER_ICON: Readonly<Record<HandoverState, { icon: IconName; color: string }>> = {
  WAITING: { icon: "timer-sand", color: colors.warning },
  EXACT: { icon: "check-decagram", color: colors.success },
  DIFFERENT: { icon: "alert-circle-outline", color: colors.danger },
  DISPUTED: { icon: "account-search-outline", color: colors.danger },
};

function HandoverRow({
  handover,
  money,
}: {
  readonly handover: MyCash["handovers"][number];
  readonly money: (amountMinor: string) => string;
}) {
  const { t, locale } = useI18n();
  const state = handoverState(handover);
  const { icon, color } = HANDOVER_ICON[state];
  const status = {
    WAITING: t.handoverWaiting,
    EXACT: t.handoverExact,
    DIFFERENT: fill(t.handoverDifferent, { amount: money(handover.countedAmountMinor ?? "0") }),
    DISPUTED: t.handoverDisputed,
  }[state];
  return (
    <ListRow
      title={money(handover.declaredAmountMinor)}
      subtitle={`${status} · ${shortDate(handover.submittedAt, locale)}`}
      leading={<Icon name={icon} color={color} />}
    />
  );
}

function ParcelRow({
  title,
  subtitle,
  icon,
  tone,
  amount,
}: {
  readonly title: string;
  readonly subtitle: string;
  readonly icon: IconName;
  readonly tone: string;
  readonly amount: string;
}) {
  return (
    <ListRow
      title={title}
      subtitle={subtitle}
      leading={
        <View style={wl.parcelIcon}>
          <Icon name={icon} color={tone} size={20} />
        </View>
      }
      trailing={<Text style={[type.heading, { color: colors.cash }]}>{amount}</Text>}
    />
  );
}

function Figure({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <View>
      <Text style={wl.heroSmall}>{label}</Text>
      <Text style={wl.heroValue}>{value}</Text>
    </View>
  );
}

const wl = StyleSheet.create({
  hero: { borderRadius: radius.lg, padding: space.xl, gap: space.md },
  heroTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  heroLabel: {
    color: "rgba(255,255,255,0.85)",
    fontSize: 13,
    fontWeight: "700",
    letterSpacing: 0.4,
  },
  heroAmount: {
    color: colors.surface,
    fontSize: 34,
    fontWeight: "800",
    fontVariant: ["tabular-nums"],
  },
  heroRow: { flexDirection: "row", flexWrap: "wrap", gap: space.xxl },
  heroSmall: { color: "rgba(255,255,255,0.8)", fontSize: 12, fontWeight: "600" },
  heroValue: {
    color: colors.surface,
    fontSize: 16,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  parcelIcon: {
    width: 36,
    height: 36,
    borderRadius: radius.pill,
    backgroundColor: colors.canvas,
    alignItems: "center",
    justifyContent: "center",
  },
});
