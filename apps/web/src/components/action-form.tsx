"use client";

import { useActionState, useId } from "react";
import { useFormStatus } from "react-dom";

import { BUTTON_CLASS, Field, INPUT_CLASS } from "@/components/ui";
import { apiErrorMessage, fieldErrorMessage } from "@/lib/api-errors";
import { INITIAL_STATE } from "@/lib/form-state";
import type { FormState } from "@/lib/form-state";
import { MESSAGES } from "@/lib/i18n";
import type { Locale } from "@/lib/i18n";

/**
 * One command: its inputs, its button, and what the server said about it.
 *
 * Described with plain data, so a server component can lay out a form without a
 * client component of its own. Every form then behaves the same way: the button
 * disables itself while the command is in flight, a refusal appears beside the
 * input that caused it, and what was typed is still there to correct.
 */
export interface FormInput {
  readonly name: string;
  readonly label: string;
  readonly kind?:
    | "text"
    | "code"
    | "amount"
    | "number"
    | "date"
    | "datetime-local"
    | "time"
    | "tel"
    | "email"
    | "textarea"
    | "select"
    | "checkboxes";
  readonly hint?: string | undefined;
  readonly required?: boolean;
  readonly defaultValue?: string | undefined;
  readonly maxLength?: number;
  readonly min?: number | string;
  readonly max?: number | string;
  readonly step?: string;
  readonly options?: readonly { readonly value: string; readonly label: string }[];
  /** For a select that may be left unset: what "nothing chosen" is called. */
  readonly emptyLabel?: string;
}

type Action = (locale: string, previous: FormState, formData: FormData) => Promise<FormState>;

interface State extends FormState {
  /** What was typed, kept only when it was refused. */
  readonly typed: Readonly<Record<string, readonly string[]>>;
  readonly done: boolean;
}

const START: State = { ...INITIAL_STATE, typed: {}, done: false };

const TONES = {
  primary: BUTTON_CLASS,
  quiet:
    "inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60",
  danger:
    "inline-flex min-h-11 items-center justify-center rounded-lg border border-red-300 bg-white px-4 py-2 text-sm font-semibold text-red-700 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-60",
} as const;

const COLUMNS = {
  1: "space-y-4",
  2: "grid gap-4 sm:grid-cols-2",
  3: "grid gap-4 sm:grid-cols-3",
} as const;

export function ActionForm({
  action,
  locale,
  submit,
  inputs = [],
  hidden = {},
  tone = "primary",
  note,
  done,
  columns = 1,
  children,
}: {
  action: Action;
  locale: Locale;
  submit: string;
  inputs?: readonly FormInput[];
  hidden?: Readonly<Record<string, string>>;
  tone?: keyof typeof TONES;
  /** Read before choosing to click. A confirm dialog is dismissed by reflex; a sentence is not. */
  note?: string | undefined;
  /** Shown after it worked, for a form that stays on screen. */
  done?: string | undefined;
  columns?: keyof typeof COLUMNS;
  children?: React.ReactNode;
}) {
  const id = useId();
  const [state, run] = useActionState(async (_previous: State, formData: FormData) => {
    const result = await action(locale, INITIAL_STATE, formData);
    return {
      ...result,
      done: result.error === null,
      typed: result.error === null ? {} : typedIn(formData),
    };
  }, START);

  if (state.credential !== undefined) {
    return <Credential credential={state.credential} locale={locale} />;
  }
  const onInput = inputs.some((input) => state.fieldErrors[input.name] !== undefined);

  return (
    <form action={run} className="space-y-4">
      {Object.entries(hidden).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      {inputs.length === 0 ? null : (
        <div className={COLUMNS[columns]}>
          {inputs.map((input) => (
            <Field
              key={input.name}
              label={input.label}
              name={`${id}-${input.name}`}
              hint={input.hint}
              error={fieldErrorMessage(state.fieldErrors[input.name], locale)}
            >
              <Control
                input={input}
                id={`${id}-${input.name}`}
                typed={state.typed[input.name]}
                invalid={state.fieldErrors[input.name] !== undefined}
              />
            </Field>
          ))}
        </div>
      )}
      {children}
      {note === undefined ? null : <p className="text-sm text-amber-800">{note}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <Submit label={submit} pending={MESSAGES[locale].loading} className={TONES[tone]} />
        {!state.done ? null : state.notice !== undefined ? (
          <p role="status" className="text-sm font-medium text-amber-800">
            {state.notice}
          </p>
        ) : done !== undefined ? (
          <p role="status" className="text-sm font-medium text-emerald-700">
            {done}
          </p>
        ) : null}
      </div>
      {state.error === null || onInput ? null : (
        <p role="alert" className="text-sm font-medium text-red-700">
          {apiErrorMessage(state.error, locale)}
        </p>
      )}
    </form>
  );
}

function Credential({
  credential,
  locale,
}: {
  credential: NonNullable<FormState["credential"]>;
  locale: Locale;
}) {
  const messages = MESSAGES[locale];
  return (
    <div
      role="status"
      className="space-y-3 rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-sm"
    >
      <p className="font-medium text-emerald-900">{messages.credentialShownOnce}</p>
      <dl className="space-y-2">
        <div>
          <dt className="text-emerald-800">{messages.email}</dt>
          <dd className="ltr-isolate font-mono break-all select-all">{credential.email}</dd>
        </div>
        <div>
          <dt className="text-emerald-800">{messages.temporaryPassword}</dt>
          <dd className="ltr-isolate font-mono text-base break-all select-all">
            {credential.password}
          </dd>
        </div>
      </dl>
    </div>
  );
}

function Control({
  input,
  id,
  typed,
  invalid,
}: {
  input: FormInput;
  id: string;
  typed: readonly string[] | undefined;
  invalid: boolean;
}) {
  const kind = input.kind ?? "text";
  // React resets a form after its action, including a refused one, so what was
  // typed has to become the default it resets to.
  const value = typed === undefined ? (input.defaultValue ?? "") : (typed[0] ?? "");
  const described = [
    input.hint === undefined ? null : `${id}-hint`,
    invalid ? `${id}-error` : null,
  ].filter((part) => part !== null);
  const shared = {
    id,
    name: input.name,
    required: input.required ?? false,
    "aria-invalid": invalid,
    ...(described.length === 0 ? {} : { "aria-describedby": described.join(" ") }),
  };

  if (kind === "textarea") {
    return (
      <textarea
        {...shared}
        rows={3}
        maxLength={input.maxLength}
        defaultValue={value}
        className={INPUT_CLASS}
      />
    );
  }
  if (kind === "select") {
    return (
      // Keyed by its value: React does not re-apply a select's default on reset.
      <select key={value} {...shared} defaultValue={value} className={INPUT_CLASS}>
        {input.emptyLabel === undefined ? null : <option value="">{input.emptyLabel}</option>}
        {(input.options ?? []).map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    );
  }
  if (kind === "checkboxes") {
    const chosen = new Set(typed ?? (input.defaultValue ?? "").split(","));
    return (
      <div id={id} role="group" className="flex flex-wrap gap-x-5 gap-y-2">
        {(input.options ?? []).map((option) => (
          <label key={option.value} className="inline-flex min-h-9 items-center gap-2 text-sm">
            <input
              type="checkbox"
              name={input.name}
              value={option.value}
              defaultChecked={chosen.has(option.value)}
              className="size-4 accent-brand"
            />
            {option.label}
          </label>
        ))}
      </div>
    );
  }
  return (
    <input
      {...shared}
      type={kind === "amount" || kind === "code" ? "text" : kind}
      inputMode={kind === "amount" ? "decimal" : undefined}
      autoComplete="off"
      maxLength={input.maxLength}
      min={input.min}
      max={input.max}
      step={input.step}
      defaultValue={value}
      className={
        kind === "amount" || kind === "number"
          ? `${INPUT_CLASS} ltr-isolate text-end tabular-nums`
          : kind === "code" || kind === "tel" || kind === "email"
            ? `${INPUT_CLASS} ltr-isolate`
            : INPUT_CLASS
      }
    />
  );
}

function Submit({
  label,
  pending: pendingLabel,
  className,
}: {
  label: string;
  pending: string;
  className: string;
}) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className={className}>
      {pending ? pendingLabel : label}
    </button>
  );
}

function typedIn(formData: FormData): Record<string, string[]> {
  const typed: Record<string, string[]> = {};
  for (const name of new Set(formData.keys())) {
    typed[name] = formData.getAll(name).filter((value) => typeof value === "string");
  }
  return typed;
}
