import Link from "next/link";

import { formatMoney } from "@/lib/format";
import { MESSAGES } from "@/lib/i18n";
import type { Locale } from "@/lib/i18n";
import { labelOf } from "@/lib/labels";
import type { LabelKind } from "@/lib/labels";

const TONES = {
  neutral: { icon: "○", className: "bg-slate-100 text-slate-700" },
  active: { icon: "◑", className: "bg-blue-50 text-blue-800" },
  good: { icon: "✓", className: "bg-emerald-50 text-emerald-800" },
  warning: { icon: "!", className: "bg-amber-50 text-amber-900" },
  bad: { icon: "!", className: "bg-red-50 text-red-800" },
  off: { icon: "✕", className: "bg-slate-100 text-slate-500" },
} as const;

/**
 * How each status reads at a glance. A status missing here is neutral. The
 * icon repeats the colour, so the meaning survives for someone who cannot
 * tell red from green.
 */
const STATUS_TONE: Readonly<Record<string, keyof typeof TONES>> = {
  PICKED_UP: "active",
  AT_HUB: "active",
  IN_TRANSIT: "active",
  OUT_FOR_DELIVERY: "active",
  DELIVERED: "good",
  ATTEMPT_FAILED: "warning",
  RETURN_PENDING: "warning",
  CANCELLED: "off",
  // Work somebody still has to do.
  SUBMITTED: "warning",
  INVESTIGATING: "active",
  ESCALATED: "bad",
  DISPUTED: "bad",
  PENDING_MERCHANT: "warning",
  MAINTENANCE: "warning",
  SUSPENDED: "bad",
  FAILED: "bad",
  MISSING: "bad",
  UNEXPECTED: "warning",
  SKIPPED: "warning",
  // Under way.
  ACCEPTED: "active",
  ASSIGNED: "active",
  PUBLISHED: "active",
  IN_PROGRESS: "active",
  ARRIVED: "active",
  SEALED: "active",
  RECEIVED: "active",
  ISSUED: "active",
  // Done.
  APPROVED: "good",
  CONFIRMED: "good",
  RESOLVED: "good",
  RECONCILED: "good",
  COLLECTED: "good",
  COMPLETED: "good",
  PAID: "good",
  SCANNED: "good",
  ACTIVE: "good",
  // Over.
  REJECTED: "off",
  CLOSED: "off",
  INACTIVE: "off",
  DISABLED: "off",
};

export function StatusBadge({
  kind,
  status,
  locale,
}: {
  kind: LabelKind;
  status: string;
  locale: Locale;
}) {
  const { icon, className } = TONES[STATUS_TONE[status] ?? "neutral"];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap ${className}`}
    >
      <span aria-hidden="true">{icon}</span>
      {labelOf(kind, status, locale)}
    </span>
  );
}

/** An amount in its own currency. Kept left to right, so Arabic never reorders the digits. */
export function Money({
  minor,
  currency,
  exponent,
  locale,
}: {
  /** Minor units as the API sends them: a decimal string a JSON number would round. */
  minor: string | bigint;
  currency: string;
  exponent: number;
  locale: Locale;
}) {
  return (
    <span className="ltr-isolate whitespace-nowrap tabular-nums">
      {formatMoney(BigInt(minor), exponent, locale)} {currency}
    </span>
  );
}

export function StatCard({
  label,
  value,
  hint,
  href,
  tone = "plain",
}: {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  href?: string | undefined;
  tone?: "plain" | "attention" | "money";
}) {
  const toneClass =
    tone === "attention"
      ? "border-amber-300 bg-amber-50"
      : tone === "money"
        ? "border-brand/30 bg-brand-soft"
        : "border-slate-200 bg-white";

  const inner = (
    <>
      <p className="text-sm text-slate-600">{label}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums">{value}</p>
      {hint === undefined ? null : <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </>
  );

  const className = `block rounded-xl border p-4 ${toneClass}`;
  return href === undefined ? (
    <div className={className}>{inner}</div>
  ) : (
    <Link href={href} className={`${className} transition hover:border-brand`}>
      {inner}
    </Link>
  );
}

export function Field({
  label,
  name,
  hint,
  error,
  children,
}: {
  label: string;
  name: string;
  hint?: string | undefined;
  error?: string | undefined;
  children: React.ReactNode;
}) {
  const hintId = hint === undefined ? undefined : `${name}-hint`;
  const errorId = error === undefined ? undefined : `${name}-error`;
  return (
    <div>
      <label htmlFor={name} className="block text-sm font-medium text-slate-800">
        {label}
      </label>
      {hint === undefined ? null : (
        <p id={hintId} className="mt-0.5 text-xs text-slate-500">
          {hint}
        </p>
      )}
      <div className="mt-1.5">{children}</div>
      {error === undefined ? null : (
        <p id={errorId} role="alert" className="mt-1 text-sm font-medium text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}

export const INPUT_CLASS =
  "block w-full min-h-11 rounded-lg border border-slate-300 bg-white px-3 py-2 " +
  "text-base placeholder:text-slate-400 focus:border-brand focus:outline-none " +
  "focus:ring-2 focus:ring-brand/30";

export const BUTTON_CLASS =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-brand px-4 py-2 " +
  "text-sm font-semibold text-white transition hover:bg-brand-dark " +
  "disabled:cursor-not-allowed disabled:opacity-60";

export function PageHeader({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <h1 className="text-xl font-bold text-slate-900">{title}</h1>
      {children}
    </div>
  );
}

/** A titled block of a page. */
export function Panel({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string | undefined;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
      {hint === undefined ? null : <p className="text-sm text-slate-600">{hint}</p>}
      {children}
    </section>
  );
}

/** What is known about one thing, as label and value. A null value is left out. */
export function Facts({
  items,
}: {
  items: readonly { readonly label: string; readonly value: React.ReactNode }[];
}) {
  return (
    <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
      {items
        .filter((item) => item.value !== null)
        .map((item) => (
          <div key={item.label}>
            <dt className="text-xs text-slate-500">{item.label}</dt>
            <dd className="mt-0.5 text-sm font-medium break-words text-slate-900">{item.value}</dd>
          </div>
        ))}
    </dl>
  );
}

/** A form tucked behind its button. Native, so it opens without waiting for JavaScript. */
export function Disclosure({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <details className="group">
      <summary className="inline-flex min-h-9 cursor-pointer list-none items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-800 transition hover:bg-slate-50 [&::-webkit-details-marker]:hidden">
        {label}
      </summary>
      <div className="mt-3">{children}</div>
    </details>
  );
}

/** A link that looks like the thing to do next. */
export const LINK_BUTTON_CLASS =
  "inline-flex min-h-9 items-center rounded-lg bg-brand px-3 py-1.5 text-sm font-semibold " +
  "text-white transition hover:bg-brand-dark";

/** A page made for paper. It opens beside the console, so printing a stack never loses the place. */
export function PrintLink({ href, label }: { href: string; label: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener"
      className="inline-flex min-h-9 items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 transition hover:bg-slate-50"
    >
      {label}
    </a>
  );
}

/** The way up. The arrow is drawn once and mirrored, so it points back in Arabic too. */
export function BackLink({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className="inline-block text-sm text-brand hover:underline">
      <span aria-hidden="true" className="inline-block rtl:rotate-180">
        ←
      </span>{" "}
      {label}
    </Link>
  );
}

/** A row of filters, each a real link: the choice is in the address and survives a reload. */
export function Tabs({
  tabs,
}: {
  tabs: readonly {
    readonly label: string;
    readonly href: string;
    readonly active: boolean;
  }[];
}) {
  return (
    <nav className="flex flex-wrap gap-2">
      {tabs.map((tab) => (
        <Link
          key={tab.href}
          href={tab.href}
          aria-current={tab.active ? "page" : undefined}
          className={
            tab.active
              ? "rounded-full bg-brand px-3 py-1.5 text-xs font-semibold text-white"
              : "rounded-full border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
          }
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}

/** One filter of a list, inside a plain GET form. Left empty, it does not filter. */
export function FilterSelect({
  name,
  label,
  all,
  value,
  options,
}: {
  name: string;
  label: string;
  /** What "no filter" is called. */
  all: string;
  value: string | undefined;
  options: readonly { readonly value: string; readonly label: string }[];
}) {
  return (
    <select name={name} defaultValue={value ?? ""} aria-label={label} className={INPUT_CLASS}>
      <option value="">{all}</option>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

/** The next page of a list, keeping its filters. Nothing at all on the last page. */
export function NextPage({
  cursor,
  base,
  query = {},
  locale,
}: {
  cursor: string | null;
  base: string;
  query?: Readonly<Record<string, string | undefined>>;
  locale: Locale;
}) {
  if (cursor === null) {
    return null;
  }
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== "") {
      search.set(key, value);
    }
  }
  search.set("cursor", cursor);
  return (
    <div className="flex justify-center">
      <Link
        href={`${base}?${search.toString()}`}
        className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 transition hover:bg-slate-50"
      >
        {MESSAGES[locale].loadMore}
      </Link>
    </div>
  );
}

/** An empty list says so. A table with only its headings reads as a page still loading. */
export function EmptyState({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-lg border border-dashed border-slate-300 bg-white px-4 py-8 text-center text-sm text-slate-500">
      {children}
    </p>
  );
}

export function DataTable({
  headers,
  children,
}: {
  headers: readonly string[];
  children: React.ReactNode;
}) {
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <table className="w-full text-start text-sm">
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50">
            {headers.map((h) => (
              <th
                key={h}
                className="px-4 py-3 text-start text-xs font-semibold text-slate-600 uppercase tracking-wider"
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">{children}</tbody>
      </table>
    </div>
  );
}
