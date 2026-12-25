import * as Haptics from "expo-haptics";
import * as ScreenCapture from "expo-screen-capture";
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { ApiError } from "../core/api";
import { unsentCash } from "../core/cash";
import { submitRemittance } from "../core/field-endpoints";
import type { Remittance } from "../core/field-endpoints";
import { fill } from "../core/i18n";
import { collectedParcels } from "../core/manifest";
import { GROUP_SEPARATOR, formatAmount, formatMoney, isZero, parseAmount } from "../core/money";
import type { Money } from "../core/money";
import { currentField, refreshCash, syncNow, useField } from "../services/field";
import { api, newId } from "../services/runtime";
import { BackHeader } from "../ui/back-header";
import { useI18n } from "../ui/i18n-context";
import { Banner, Button, Card, Chip, Field, Icon, Screen } from "../ui/kit";
import { colors, space, type } from "../ui/theme";

/**
 * The cash handover at the hub (docs/01 4.6): the driver declares the amount
 * counted in front of the hub agent; the hub confirms or disputes it on their
 * side, against the ledger.
 *
 * Every delivery on this phone is sent first. The expected amount comes from the
 * ledger, so a delivery still waiting here would make an honest handover look
 * like too much money.
 *
 * An idempotency key is minted when the screen opens and kept until the amount or
 * the reason changes. The backend returns the same remittance on replay, so a
 * retry after a lost answer never creates a second one.
 */
export default function Handover() {
  const { t, locale } = useI18n();
  const field = useField();
  const { cash } = field;
  const [typed, setTyped] = useState<string | null>(null);
  const [hubId, setHubId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [askReason, setAskReason] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ remittance: Remittance; exponent: number } | null>(null);
  const attempt = useRef({ key: newId(), of: "" });

  const screenshotPrevention = field.features["DRIVER_SCREENSHOT_PREVENTION_ENABLED"] === true;
  useEffect(() => {
    if (!screenshotPrevention) return;
    void ScreenCapture.preventScreenCaptureAsync("handover");
    return () => {
      void ScreenCapture.allowScreenCaptureAsync("handover");
    };
  }, [screenshotPrevention]);

  useEffect(() => {
    // Sends what is waiting, then reads the ledger: the figure on screen is the
    // one the hub will expect.
    void syncNow()
      .then(refreshCash)
      .catch(() => undefined);
  }, []);

  const due = cash?.toHandOver ?? null;
  const routeHub = field.todayManifests.find((m) => m.startHubId !== null)?.startHubId ?? null;
  const hubs = cash?.hubs ?? [];
  const chosen = hubId ?? hubs.find((hub) => hub.id === routeHub)?.id ?? hubs[0]?.id ?? null;
  // Prefilled with what is due; the driver types what they actually counted.
  const amount =
    typed ??
    (due === null
      ? ""
      : formatAmount(due.amountMinor, due.currencyExponent, "en").split(GROUP_SEPARATOR).join(""));

  const declare = async () => {
    setError(null);
    setBusy(true);
    try {
      await syncNow();
      const latest = await refreshCash();
      const { todayManifests, pending } = currentField();
      if (latest === null) return setError(t.needsNetwork);
      if (unsentCash(collectedParcels(todayManifests, pending)).length > 0) {
        return setError(t.unsentCashBlocks);
      }
      if (chosen === null) return setError(t.noHub);
      // The figure moved while they were counting (a delivery just got through):
      // they must see it before declaring against it.
      if (latest.toHandOver.amountMinor !== due?.amountMinor) return setError(t.amountMoved);
      const { currency, currencyExponent } = latest.toHandOver;
      const minor = parseAmount(amount, currencyExponent);
      if (minor === null) return setError(t.amountInvalid);
      const notes = reason.trim();
      if (askReason && notes === "") return setError(t.overReason);

      // One key per declaration: the same amount again is a retry, another
      // amount is another declaration.
      const of = JSON.stringify([chosen, minor, currency, notes]);
      if (attempt.current.of !== of) {
        attempt.current = {
          key: attempt.current.of === "" ? attempt.current.key : newId(),
          of,
        };
      }
      const remittance = await submitRemittance(await api(), {
        driverId: latest.driverId,
        hubId: chosen,
        declaredAmountMinor: minor,
        currency,
        idempotencyKey: attempt.current.key,
        ...(notes === "" ? {} : { notes }),
      });
      await refreshCash();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setDone({ remittance, exponent: currencyExponent });
    } catch (failure) {
      if (!(failure instanceof ApiError)) throw failure;
      if (failure.code === "OVER_REMITTANCE_REASON_REQUIRED") {
        setAskReason(true);
      } else if (failure.code === "NOTHING_TO_REMIT") {
        setError(t.nothingToRemit);
      } else {
        setError(failure.transient ? t.needsNetwork : t.tryAgain);
      }
    } finally {
      setBusy(false);
    }
  };

  if (done !== null) {
    const { remittance: r } = done;
    const money = (amountMinor: string): Money => ({
      amountMinor,
      currency: r.currency,
      currencyExponent: done.exponent,
    });
    const difference = BigInt(r.declaredAmountMinor) - BigInt(r.expectedAmountMinor);
    return (
      <Screen
        edges={["top", "bottom"]}
        footer={<Button label={t.dismiss} icon="check" onPress={() => router.back()} />}
      >
        <BackHeader title={t.handoverTitle} />
        <Card style={{ alignItems: "center", paddingVertical: space.xxl }}>
          <Icon name="check-decagram" size={56} color={colors.success} />
          <Text style={type.title}>{fill(t.declared, { code: r.code })}</Text>
        </Card>
        <Card>
          <Line label={t.amountCounted} value={formatMoney(money(r.declaredAmountMinor), locale)} />
          <Line label={t.expected} value={formatMoney(money(r.expectedAmountMinor), locale)} />
          <Line
            label={t.difference}
            value={formatMoney(money(difference.toString()), locale)}
            tone={difference === 0n ? colors.success : colors.danger}
          />
        </Card>
      </Screen>
    );
  }

  const blocked = cash === null ? t.cashUnknown : hubs.length === 0 ? t.noHub : null;

  return (
    <Screen
      edges={["top", "bottom"]}
      footer={
        <Button
          label={t.declare}
          icon="bank-transfer-in"
          variant="cash"
          busy={busy}
          disabled={blocked !== null}
          onPress={() => void declare()}
        />
      }
    >
      <BackHeader title={t.handoverTitle} />
      <Text style={type.body}>{t.handoverBody}</Text>
      {due === null ? null : (
        <Card tone="cash">
          <Text style={[type.label, { color: colors.cash }]}>{t.toHandOver.toUpperCase()}</Text>
          <Text style={ho.amount}>{formatMoney(due, locale)}</Text>
          {isZero(due) ? <Text style={type.caption}>{t.nothingToRemit}</Text> : null}
        </Card>
      )}
      <Field
        label={`${t.amountCounted} (${due?.currency ?? ""})`}
        value={amount}
        onChangeText={setTyped}
        keyboardType="decimal-pad"
        style={ho.input}
      />
      {hubs.length < 2 ? null : (
        <View style={{ gap: space.sm }}>
          <Text style={type.label}>{t.chooseHub}</Text>
          <View style={ho.hubs}>
            {hubs.map((hub) => (
              <Chip
                key={hub.id}
                label={hub.name}
                tone={hub.id === chosen ? "info" : "neutral"}
                icon={hub.id === chosen ? "check" : "warehouse"}
                onPress={() => setHubId(hub.id)}
              />
            ))}
          </View>
        </View>
      )}
      {askReason ? (
        <Field
          label={t.overReason}
          placeholder={t.overReasonHint}
          value={reason}
          onChangeText={setReason}
          maxLength={500}
        />
      ) : null}
      {blocked === null ? null : <Banner tone="warning" icon="alert-outline" text={blocked} />}
      {error === null ? null : <Banner tone="danger" icon="alert-circle-outline" text={error} />}
    </Screen>
  );
}

function Line({
  label,
  value,
  tone,
}: {
  readonly label: string;
  readonly value: string;
  readonly tone?: string;
}) {
  return (
    <View style={ho.line}>
      <Text style={type.caption}>{label}</Text>
      <Text style={[type.heading, tone === undefined ? null : { color: tone }]}>{value}</Text>
    </View>
  );
}

const ho = StyleSheet.create({
  amount: { fontSize: 32, fontWeight: "800", color: colors.ink, fontVariant: ["tabular-nums"] },
  input: {
    minHeight: 64,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 14,
    backgroundColor: colors.surface,
    color: colors.ink,
    fontSize: 28,
    fontWeight: "800",
    textAlign: "center",
    fontVariant: ["tabular-nums"],
  },
  hubs: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  line: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    minHeight: 40,
  },
});
