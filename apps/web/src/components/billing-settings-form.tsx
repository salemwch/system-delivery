"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";

import { BUTTON_CLASS, Field, INPUT_CLASS } from "@/components/ui";
import { Refusal } from "@/components/refusal";
import { fieldErrorMessage } from "@/lib/api-errors";
import { translate } from "@/lib/copy";
import { FINANCE } from "@/lib/finance-copy";
import { INITIAL_STATE } from "@/lib/form-state";
import { updateBillingSettings } from "@/lib/invoice-actions";
import { MESSAGES } from "@/lib/i18n";
import type { Locale } from "@/lib/i18n";

/**
 * The tenant's billing configuration.
 *
 * ⚠️ Changing the VAT rate NEVER touches an existing invoice. Every document
 * stores the rate it was drafted with, so a correction today cannot rewrite what
 * a customer was charged last quarter — which is why this screen carries no
 * warning about historical data: there is nothing to warn about.
 *
 * The rate is entered as a percentage ("19", "19.5") and stored in basis points.
 * Entering it in basis points would be technically honest and practically a
 * source of hundredfold mistakes.
 */
export function BillingSettingsForm({
  locale,
  vatRateBp,
  stampDuty,
  paymentTermsDays,
  remittanceSlaHours,
  legalName,
  taxIdentifier,
  legalAddress,
  currency,
  exponent,
}: {
  locale: Locale;
  vatRateBp: number;
  /** Already formatted as a decimal string by the page. */
  stampDuty: string;
  paymentTermsDays: number;
  remittanceSlaHours: number;
  legalName: string | null;
  taxIdentifier: string | null;
  legalAddress: string | null;
  currency: string;
  exponent: number;
}) {
  const messages = MESSAGES[locale];
  const t = translate(FINANCE, locale);
  const [state, action] = useActionState(updateBillingSettings.bind(null, locale), INITIAL_STATE);

  return (
    <form
      action={action}
      className="max-w-xl space-y-4 rounded-xl border border-slate-200 bg-white p-4"
    >
      <input type="hidden" name="exponent" value={exponent} />

      <Field
        label={messages.vatRate}
        name="vatRate"
        error={fieldErrorMessage(state.fieldErrors["vatRate"], locale)}
      >
        <input
          id="vatRate"
          type="text"
          inputMode="decimal"
          name="vatRate"
          required
          // Basis points → percent for display. Two decimals, so 1950 shows as
          // "19.50" and round-trips back to 1950 exactly.
          defaultValue={(vatRateBp / 100).toFixed(2)}
          className={`${INPUT_CLASS} text-end tabular-nums`}
        />
      </Field>

      <Field
        label={`${messages.stampDuty} (${currency})`}
        name="stampDuty"
        error={fieldErrorMessage(state.fieldErrors["stampDuty"], locale)}
      >
        <input
          id="stampDuty"
          type="text"
          inputMode="decimal"
          name="stampDuty"
          required
          defaultValue={stampDuty}
          className={`${INPUT_CLASS} text-end tabular-nums`}
        />
      </Field>

      <Field
        label={messages.paymentTerms}
        name="paymentTermsDays"
        error={fieldErrorMessage(state.fieldErrors["paymentTermsDays"], locale)}
      >
        <input
          id="paymentTermsDays"
          type="number"
          name="paymentTermsDays"
          min={0}
          max={365}
          required
          defaultValue={paymentTermsDays}
          className={`${INPUT_CLASS} text-end tabular-nums`}
        />
      </Field>

      <Field
        label={t.remittanceSla}
        name="remittanceSlaHours"
        hint={t.remittanceSlaHint}
        error={fieldErrorMessage(state.fieldErrors["remittanceSlaHours"], locale)}
      >
        <input
          id="remittanceSlaHours"
          type="number"
          name="remittanceSlaHours"
          min={1}
          max={720}
          required
          defaultValue={remittanceSlaHours}
          className={`${INPUT_CLASS} text-end tabular-nums`}
        />
      </Field>

      <Field
        label={messages.legalName}
        name="legalName"
        error={fieldErrorMessage(state.fieldErrors["legalName"], locale)}
      >
        <input
          id="legalName"
          name="legalName"
          maxLength={200}
          defaultValue={legalName ?? ""}
          className={INPUT_CLASS}
        />
      </Field>

      <Field
        label={messages.taxIdentifier}
        name="taxIdentifier"
        error={fieldErrorMessage(state.fieldErrors["taxIdentifier"], locale)}
      >
        <input
          id="taxIdentifier"
          name="taxIdentifier"
          maxLength={50}
          defaultValue={taxIdentifier ?? ""}
          className={`${INPUT_CLASS} ltr-isolate font-mono`}
        />
      </Field>

      <Field
        label={messages.legalAddress}
        name="legalAddress"
        error={fieldErrorMessage(state.fieldErrors["legalAddress"], locale)}
      >
        <textarea
          id="legalAddress"
          name="legalAddress"
          maxLength={500}
          rows={2}
          defaultValue={legalAddress ?? ""}
          className={INPUT_CLASS}
        />
      </Field>

      <div className="flex items-center gap-3">
        <SubmitButton label={messages.save} pendingLabel={messages.loading} />
        <Refusal state={state} locale={locale} inputsExplain />
      </div>
    </form>
  );
}

function SubmitButton({ label, pendingLabel }: { label: string; pendingLabel: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className={BUTTON_CLASS}>
      {pending ? pendingLabel : label}
    </button>
  );
}
