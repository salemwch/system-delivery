"use client";

import Link from "next/link";
import { useActionState, useState, useTransition } from "react";

import { ActionForm } from "@/components/action-form";
import { BUTTON_CLASS, Disclosure, Field, INPUT_CLASS, Money, StatusBadge } from "@/components/ui";
import { apiErrorMessage, fieldErrorMessage } from "@/lib/api-errors";
import { translate } from "@/lib/copy";
import { placeAddress, planParcels, suggestRoutes } from "@/lib/dispatch-actions";
import { DISPATCH } from "@/lib/dispatch-copy";
import type { RouteSuggestion, WaitingParcel } from "@/lib/dispatch-queries";
import { INITIAL_STATE } from "@/lib/form-state";
import { formatDateTime, formatDistance, formatPlace, formatWeight } from "@/lib/format";
import type { Locale } from "@/lib/i18n";
import { labelOf } from "@/lib/labels";
import type { Choice } from "@/lib/queries";

const NEW_ROUTE = "new";

interface Choices {
  readonly drivers: readonly Choice[];
  readonly vehicles: readonly Choice[];
  readonly hubs: readonly Choice[];
}

/**
 * The parcels nobody has planned, and the panel that puts the ticked ones on a
 * route (docs/08 §4.3). Suggestions give their reasons, never a score.
 */
export function QueuePlanner({
  parcels,
  day,
  choices,
  locale,
  timeZone,
}: {
  parcels: readonly WaitingParcel[];
  day: string;
  choices: Choices;
  locale: Locale;
  timeZone: string;
}) {
  const t = translate(DISPATCH, locale);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());

  const plannable = parcels.filter(canBePlanned);
  const chosen = plannable.filter((parcel) => ticked.has(parcel.legId));

  function tick(legId: string, on: boolean) {
    const next = new Set(ticked);
    if (on) {
      next.add(legId);
    } else {
      next.delete(legId);
    }
    setTicked(next);
  }

  return (
    <div className="space-y-3">
      <label className="inline-flex min-h-9 items-center gap-2 text-sm font-medium">
        <input
          type="checkbox"
          className="size-4 accent-brand"
          disabled={plannable.length === 0}
          checked={plannable.length > 0 && chosen.length === plannable.length}
          onChange={(event) => {
            setTicked(new Set(event.target.checked ? plannable.map((p) => p.legId) : []));
          }}
        />
        {t.selectAll}
      </label>

      <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
        {parcels.map((parcel) => (
          <WaitingRow
            key={parcel.legId}
            parcel={parcel}
            ticked={ticked.has(parcel.legId)}
            onTick={(on) => {
              tick(parcel.legId, on);
            }}
            locale={locale}
            timeZone={timeZone}
          />
        ))}
      </ul>

      <section className="sticky bottom-0 max-h-[70dvh] overflow-y-auto rounded-xl border border-brand/30 bg-white p-4 shadow-lg">
        {chosen.length === 0 ? (
          <p className="text-sm text-slate-600">{t.chooseParcels}</p>
        ) : (
          <PlanPanel
            // Another choice of parcels makes the suggestions below it wrong.
            key={chosen.map((parcel) => parcel.legId).join()}
            chosen={chosen}
            day={day}
            choices={choices}
            locale={locale}
          />
        )}
      </section>
    </div>
  );
}

function canBePlanned(parcel: WaitingParcel): boolean {
  return parcel.located && !parcel.needsReview;
}

function WaitingRow({
  parcel,
  ticked,
  onTick,
  locale,
  timeZone,
}: {
  parcel: WaitingParcel;
  ticked: boolean;
  onTick: (on: boolean) => void;
  locale: Locale;
  timeZone: string;
}) {
  const t = translate(DISPATCH, locale);
  const plannable = canBePlanned(parcel);
  return (
    <li className="flex gap-3 p-3">
      <input
        type="checkbox"
        aria-label={parcel.trackingNumber}
        className="mt-1 size-4 shrink-0 accent-brand"
        disabled={!plannable}
        checked={plannable && ticked}
        onChange={(event) => {
          onTick(event.target.checked);
        }}
      />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/${locale}/shipments/${parcel.shipmentId}`}
            className="ltr-isolate font-mono text-sm font-medium text-brand hover:underline"
          >
            {parcel.trackingNumber}
          </Link>
          <StatusBadge kind="shipment" status={parcel.shipmentStatus} locale={locale} />
          {parcel.legType === "LAST_MILE" ? null : (
            <span className="text-xs text-slate-600">{labelOf("leg", parcel.legType, locale)}</span>
          )}
          {parcel.attemptCount === 0 ? null : (
            <span className="text-xs text-amber-800">
              {parcel.attemptCount} {t.attempts}
            </span>
          )}
        </div>
        <p className="text-sm text-slate-800">
          <bdi>{parcel.contactName}</bdi>{" "}
          <a href={`tel:${parcel.contactPhone}`} className="ltr-isolate text-brand hover:underline">
            {parcel.contactPhone}
          </a>
        </p>
        <p className="text-sm text-slate-600">
          <bdi>{formatPlace(parcel.street, parcel.city)}</bdi>
        </p>
        <p className="flex flex-wrap gap-x-3 text-xs text-slate-500">
          <bdi>{parcel.merchantName}</bdi>
          {parcel.heldAt === null ? null : (
            <span>
              {parcel.heldAt.type === "HUB" ? t.heldAt : t.heldBy} <bdi>{parcel.heldAt.name}</bdi>
            </span>
          )}
          <span>
            {t.dueBy} {formatDateTime(parcel.dueAt, locale, timeZone)}
          </span>
          <span className="ltr-isolate">{formatWeight(parcel.weightGrams)}</span>
          {parcel.cod === undefined || parcel.cod.amountMinor === "0" ? null : (
            <span className="font-medium text-slate-700">
              <Money
                minor={parcel.cod.amountMinor}
                currency={parcel.cod.currency}
                exponent={parcel.cod.currencyExponent}
                locale={locale}
              />
            </span>
          )}
        </p>
        {plannable || parcel.addressId === null ? null : (
          <div className="space-y-2 pt-1">
            <p className="text-sm font-medium text-amber-800">
              <span aria-hidden="true">! </span>
              {parcel.located ? t.checkAddress : t.noPosition}
            </p>
            <Disclosure label={t.placePin}>
              <ActionForm
                action={placeAddress}
                locale={locale}
                submit={t.save}
                done={t.pinPlaced}
                hidden={{ addressId: parcel.addressId }}
                inputs={[
                  {
                    name: "position",
                    label: t.position,
                    kind: "code",
                    hint: t.positionHint,
                    required: true,
                    maxLength: 2000,
                  },
                  {
                    name: "accessNotes",
                    label: t.accessNotes,
                    hint: t.accessNotesHint,
                    maxLength: 1000,
                  },
                ]}
              />
            </Disclosure>
          </div>
        )}
      </div>
    </li>
  );
}

/** The one hub every parcel waits at, which is where their route leaves from. */
function hubHolding(parcels: readonly WaitingParcel[]): string | undefined {
  const holders = new Set(
    parcels.map(({ heldAt }) => (heldAt?.type === "HUB" ? heldAt.id : undefined)),
  );
  return holders.size === 1 ? [...holders][0] : undefined;
}

function PlanPanel({
  chosen,
  day,
  choices,
  locale,
}: {
  chosen: readonly WaitingParcel[];
  day: string;
  choices: Choices;
  locale: Locale;
}) {
  const t = translate(DISPATCH, locale);
  const [state, plan, planning] = useActionState(planParcels.bind(null, locale), INITIAL_STATE);
  const [target, setTarget] = useState(NEW_ROUTE);
  const [found, setFound] = useState<Awaited<ReturnType<typeof suggestRoutes>> | null>(null);
  const [searching, startSearch] = useTransition();
  const legIds = chosen.map((parcel) => parcel.legId);

  function search() {
    startSearch(async () => {
      const result = await suggestRoutes(legIds, day);
      setFound(result);
      const best = "routes" in result ? result.routes.find((route) => route.fits) : undefined;
      setTarget(best?.routeId ?? NEW_ROUTE);
    });
  }

  return (
    <form action={plan} className="space-y-4">
      <input type="hidden" name="legIds" value={legIds.join()} />
      <input type="hidden" name="plannedDate" value={day} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-semibold">
          {chosen.length} {t.selected}{" "}
          <span className="font-normal text-slate-600">
            {chosen.reduce((sum, parcel) => sum + parcel.parcelCount, 0)} {t.parcels},{" "}
            <span className="ltr-isolate">
              {formatWeight(chosen.reduce((sum, parcel) => sum + parcel.weightGrams, 0))}
            </span>
          </span>
        </p>
        <button
          type="button"
          onClick={search}
          disabled={searching}
          className="min-h-9 rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium transition hover:bg-slate-50 disabled:opacity-60"
        >
          {t.findRoutes}
        </button>
      </div>

      {found !== null && "error" in found ? (
        <p role="alert" className="text-sm font-medium text-red-700">
          {apiErrorMessage(found.error, locale)}
        </p>
      ) : null}
      {found !== null && "routes" in found && found.routes.length === 0 ? (
        <p className="text-sm text-slate-600">{t.noDrafts}</p>
      ) : null}

      <fieldset className="space-y-2">
        <legend className="sr-only">{t.route}</legend>
        {found !== null && "routes" in found
          ? found.routes.map((route) => (
              <SuggestionOption
                key={route.routeId}
                route={route}
                checked={target === route.routeId}
                onChoose={() => {
                  setTarget(route.routeId);
                }}
                locale={locale}
              />
            ))
          : null}
        <label className="flex min-h-11 items-center gap-3 rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium has-checked:border-brand has-checked:bg-brand-soft">
          <input
            type="radio"
            name="target"
            value={NEW_ROUTE}
            checked={target === NEW_ROUTE}
            onChange={() => {
              setTarget(NEW_ROUTE);
            }}
            className="size-4 accent-brand"
          />
          {t.newRoute}
        </label>
      </fieldset>

      {target === NEW_ROUTE ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Pick name="driverId" label={t.driver} options={choices.drivers} none={t.noDriverYet} />
          <Pick name="vehicleId" label={t.vehicle} options={choices.vehicles} none="—" />
          <Pick
            name="startHubId"
            label={t.startHub}
            options={choices.hubs}
            none="—"
            defaultValue={hubHolding(chosen) ?? ""}
          />
          <Field
            label={t.startsAt}
            name="startsAt"
            error={fieldErrorMessage(state.fieldErrors["startsAt"], locale)}
          >
            <input id="startsAt" name="startsAt" type="time" className={INPUT_CLASS} />
          </Field>
        </div>
      ) : null}

      {state.error === null ? null : (
        <p role="alert" className="text-sm font-medium text-red-700">
          {apiErrorMessage(state.error, locale)}
        </p>
      )}
      <button type="submit" disabled={planning} className={BUTTON_CLASS}>
        {target === NEW_ROUTE ? t.createRoute : t.addToRoute}
      </button>
    </form>
  );
}

function SuggestionOption({
  route,
  checked,
  onChoose,
  locale,
}: {
  route: RouteSuggestion;
  checked: boolean;
  onChoose: () => void;
  locale: Locale;
}) {
  const t = translate(DISPATCH, locale);
  const { planned, capacity } = route.parcels;
  return (
    <label className="flex gap-3 rounded-lg border border-slate-200 px-3 py-2 text-sm has-checked:border-brand has-checked:bg-brand-soft has-disabled:opacity-60">
      <input
        type="radio"
        name="target"
        value={route.routeId}
        checked={checked}
        onChange={onChoose}
        disabled={!route.fits}
        className="mt-0.5 size-4 accent-brand"
      />
      <span className="space-y-0.5">
        <span className="block font-medium">
          {route.driverName ?? t.noDriverYet}{" "}
          <span className="ltr-isolate font-mono text-xs text-slate-600">{route.code}</span>
        </span>
        <span className="flex flex-wrap gap-x-3 text-xs text-slate-600">
          <span>
            <span className="ltr-isolate">+{formatDistance(Math.max(route.detourM, 1))}</span>{" "}
            {t.extraDistance}
          </span>
          <span>
            <span className="ltr-isolate">
              {route.stopsBefore} → {route.stopsAfter}
            </span>{" "}
            {t.stops}
          </span>
          <span className={route.fits ? "" : "font-medium text-red-700"}>
            {route.fits
              ? capacity === null
                ? `${String(planned)} ${t.parcels}`
                : `${t.capacity} ${String(planned)} / ${String(capacity)}`
              : t.tooFull}
          </span>
          {route.deliveriesInArea === 0 ? null : (
            <span>
              {route.deliveriesInArea} {t.knowsArea}
            </span>
          )}
        </span>
      </span>
    </label>
  );
}

function Pick({
  name,
  label,
  options,
  none,
  defaultValue = "",
}: {
  name: string;
  label: string;
  options: readonly Choice[];
  none: string;
  defaultValue?: string;
}) {
  const [value, setValue] = useState(defaultValue);
  return (
    <Field label={label} name={name}>
      {/* Held in state: React resets an uncontrolled select when the form is refused. */}
      <select
        id={name}
        name={name}
        value={value}
        onChange={(event) => {
          setValue(event.target.value);
        }}
        className={INPUT_CLASS}
      >
        <option value="">{none}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </Field>
  );
}
