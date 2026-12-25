import { notFound } from "next/navigation";

import { ActionForm } from "@/components/action-form";
import type { FormInput } from "@/components/action-form";
import { BackLink, Disclosure, PageHeader, Panel } from "@/components/ui";
import { fetchComplaintDeadlines } from "@/lib/complaint-queries";
import type { ComplaintDeadline } from "@/lib/complaint-queries";
import { translate } from "@/lib/copy";
import { formatDay, weekdayName } from "@/lib/format";
import { MESSAGES, toLocale } from "@/lib/i18n";
import type { Locale } from "@/lib/i18n";
import { labelOf, optionsOf } from "@/lib/labels";
import { P } from "@/lib/permissions";
import { hasPermission, requireSession } from "@/lib/session";
import {
  addHoliday,
  removeHoliday,
  saveComplaintDeadlines,
  saveFailureReason,
  savePromise,
  saveWeek,
} from "@/lib/settings-actions";
import { SETTINGS } from "@/lib/settings-copy";
import { fetchOperatingSettings } from "@/lib/settings-queries";
import type { FailureReason, OperatingSettings } from "@/lib/settings-queries";

/**
 * How the courier works: when, on which days not, why a delivery may fail, and
 * what each service promises.
 *
 * None of it is decoration. The week decides the date a customer is given, and a
 * reason that sends the parcel back saves two more trips to somebody who said no.
 */
export default async function OperationsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: raw } = await params;
  const locale = toLocale(raw);
  const t = translate(SETTINGS, locale);
  const session = await requireSession(locale);
  if (!hasPermission(session, P.TENANT_UPDATE)) {
    notFound();
  }
  const [settings, deadlines] = await Promise.all([
    fetchOperatingSettings(),
    hasPermission(session, P.COMPLAINT_READ) && hasPermission(session, P.FEATURE_MANAGE)
      ? fetchComplaintDeadlines()
      : null,
  ]);

  return (
    <div className="max-w-4xl space-y-6">
      <BackLink href={`/${locale}/settings`} label={MESSAGES[locale].settings} />
      <PageHeader title={t.operations} />
      <Week days={settings.workingHours} locale={locale} />
      <Holidays holidays={settings.holidays} locale={locale} />
      <Reasons reasons={settings.failureReasons} locale={locale} />
      <Promises promises={settings.slaTemplates} locale={locale} />
      {deadlines === null ? null : <Deadlines deadlines={deadlines} locale={locale} />}
    </div>
  );
}

function Week({ days, locale }: { days: OperatingSettings["workingHours"]; locale: Locale }) {
  const t = translate(SETTINGS, locale);
  return (
    <Panel title={t.week} hint={t.weekHint}>
      <ActionForm
        action={saveWeek}
        locale={locale}
        submit={t.save}
        done={t.saved}
        columns={3}
        inputs={days.flatMap((day): FormInput[] => {
          const name = weekdayName(day.dayOfWeek, locale);
          return [
            {
              name: `working${String(day.dayOfWeek)}`,
              label: name,
              kind: "checkboxes",
              options: [{ value: "yes", label: t.working }],
              defaultValue: day.isWorking ? "yes" : "",
            },
            {
              name: `opens${String(day.dayOfWeek)}`,
              label: t.opens,
              kind: "time",
              required: true,
              defaultValue: day.opensAt,
            },
            {
              name: `closes${String(day.dayOfWeek)}`,
              label: t.closes,
              kind: "time",
              required: true,
              defaultValue: day.closesAt,
            },
          ];
        })}
      />
    </Panel>
  );
}

function Holidays({
  holidays,
  locale,
}: {
  holidays: OperatingSettings["holidays"];
  locale: Locale;
}) {
  const t = translate(SETTINGS, locale);
  return (
    <Panel title={t.holidays} hint={t.holidaysHint}>
      {holidays.length === 0 ? (
        <p className="text-sm text-slate-600">{t.noHolidays}</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {holidays.map((holiday) => (
            <li key={holiday.day} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2">
              <span className="min-w-40 text-sm font-medium">{formatDay(holiday.day, locale)}</span>
              <bdi className="flex-1 text-sm text-slate-600">{holiday.label}</bdi>
              <ActionForm
                action={removeHoliday}
                locale={locale}
                submit={t.remove}
                tone="quiet"
                hidden={{ day: holiday.day }}
              />
            </li>
          ))}
        </ul>
      )}
      <ActionForm
        action={addHoliday}
        locale={locale}
        submit={t.addHoliday}
        tone="quiet"
        columns={2}
        inputs={[
          { name: "day", label: t.day, kind: "date", required: true },
          { name: "label", label: t.occasion, maxLength: 200 },
        ]}
      />
    </Panel>
  );
}

function Reasons({ reasons, locale }: { reasons: readonly FailureReason[]; locale: Locale }) {
  const t = translate(SETTINGS, locale);
  const last = Math.max(0, ...reasons.map((reason) => reason.displayOrder));
  return (
    <Panel title={t.reasons} hint={t.reasonsHint}>
      <ul className="divide-y divide-slate-100">
        {reasons.map((reason) => (
          <li key={reason.code} className="py-3">
            <Disclosure label={reason.labels[locale] ?? reason.code}>
              <ActionForm
                action={saveFailureReason}
                locale={locale}
                submit={t.save}
                done={t.saved}
                columns={3}
                hidden={{ code: reason.code }}
                inputs={reasonInputs(locale, reason)}
              />
            </Disclosure>
            <p className="mt-1 text-xs text-slate-600">
              {reason.allowsReattempt ? t.retry : t.goBack}
              {reason.active ? null : <strong> · {t.retired}</strong>}
            </p>
          </li>
        ))}
      </ul>
      <Disclosure label={t.addReason}>
        <ActionForm
          action={saveFailureReason}
          locale={locale}
          submit={t.addReason}
          columns={3}
          hidden={{ offered: "YES", displayOrder: String(Math.min(1000, last + 10)) }}
          inputs={[
            {
              name: "code",
              label: t.reasonCode,
              kind: "code",
              required: true,
              maxLength: 49,
              hint: t.reasonCodeHint,
            },
            ...reasonInputs(locale),
          ]}
        />
      </Disclosure>
    </Panel>
  );
}

/** The same questions, whether a reason is new or being changed. */
function reasonInputs(locale: Locale, reason?: FailureReason): readonly FormInput[] {
  const t = translate(SETTINGS, locale);
  return [
    { name: "ar", label: t.inArabic, maxLength: 200, defaultValue: reason?.labels["ar"] },
    { name: "fr", label: t.inFrench, maxLength: 200, defaultValue: reason?.labels["fr"] },
    { name: "en", label: t.inEnglish, maxLength: 200, defaultValue: reason?.labels["en"] },
    {
      name: "after",
      label: t.after,
      kind: "select",
      options: [
        { value: "RETRY", label: t.retry },
        { value: "RETURN", label: t.goBack },
      ],
      defaultValue: reason?.allowsReattempt === false ? "RETURN" : "RETRY",
    },
    {
      name: "fault",
      label: t.fault,
      kind: "select",
      options: optionsOf("fault", locale),
      defaultValue: reason?.fault ?? "RECIPIENT",
    },
    ...(reason === undefined
      ? []
      : ([
          {
            name: "displayOrder",
            label: t.order,
            kind: "number",
            min: 0,
            max: 1000,
            required: true,
            defaultValue: String(reason.displayOrder),
          },
          {
            name: "offered",
            label: t.shown,
            kind: "select",
            options: [
              { value: "YES", label: t.shown },
              { value: "NO", label: t.retired },
            ],
            defaultValue: reason.active ? "YES" : "NO",
          },
        ] as const)),
  ];
}

function Promises({
  promises,
  locale,
}: {
  promises: OperatingSettings["slaTemplates"];
  locale: Locale;
}) {
  const t = translate(SETTINGS, locale);
  return (
    <Panel title={t.promises} hint={t.promisesHint}>
      <div className="divide-y divide-slate-100">
        {promises.map((promise) => (
          <div key={promise.serviceLevel} className="space-y-3 py-4 first:pt-0">
            <h3 className="font-semibold">
              {labelOf("serviceLevel", promise.serviceLevel, locale)}
            </h3>
            <ActionForm
              action={savePromise}
              locale={locale}
              submit={t.save}
              done={t.saved}
              tone="quiet"
              columns={3}
              hidden={{ serviceLevel: promise.serviceLevel }}
              inputs={[
                {
                  name: "deliveryHours",
                  label: t.deliveryHours,
                  kind: "number",
                  required: true,
                  min: 1,
                  max: 8760,
                  defaultValue: String(promise.deliveryHours),
                },
                {
                  name: "reattemptDelayHours",
                  label: t.retryHours,
                  kind: "number",
                  required: true,
                  min: 0,
                  max: 720,
                  defaultValue: String(promise.reattemptDelayHours),
                },
                {
                  name: "maxAttempts",
                  label: t.attempts,
                  kind: "number",
                  required: true,
                  min: 1,
                  max: 10,
                  defaultValue: String(promise.maxAttempts),
                },
              ]}
            />
          </div>
        ))}
      </div>
    </Panel>
  );
}

function Deadlines({
  deadlines,
  locale,
}: {
  deadlines: readonly ComplaintDeadline[];
  locale: Locale;
}) {
  const t = translate(SETTINGS, locale);
  return (
    <Panel title={t.deadlines} hint={t.deadlinesHint}>
      <ActionForm
        action={saveComplaintDeadlines}
        locale={locale}
        submit={t.save}
        done={t.saved}
        columns={3}
        inputs={deadlines.map((deadline) => ({
          name: deadline.type,
          label: labelOf("complaintType", deadline.type, locale),
          kind: "number",
          required: true,
          min: 1,
          max: 8760,
          defaultValue: String(deadline.dueHours),
        }))}
      />
    </Panel>
  );
}
