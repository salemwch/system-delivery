"use client";

import { useActionState, useState } from "react";

import { BUTTON_CLASS } from "@/components/ui";
import { apiErrorMessage } from "@/lib/api-errors";
import { translate } from "@/lib/copy";
import { reorderStops } from "@/lib/dispatch-actions";
import { DISPATCH } from "@/lib/dispatch-copy";
import { INITIAL_STATE } from "@/lib/form-state";
import type { Locale } from "@/lib/i18n";

const MOVE_CLASS =
  "inline-flex size-9 items-center justify-center rounded-lg border border-slate-300 " +
  "transition hover:bg-slate-50 disabled:opacity-40";

/**
 * A draft's stops, moved with buttons rather than dragged: it works with a
 * keyboard and a screen reader. Nothing is sent until the order is saved.
 */
export function StopOrder({
  routeId,
  stops,
  locale,
}: {
  routeId: string;
  stops: readonly { readonly id: string; readonly content: React.ReactNode }[];
  locale: Locale;
}) {
  const t = translate(DISPATCH, locale);
  const [order, setOrder] = useState(() => stops.map((stop) => stop.id));
  const [state, save, saving] = useActionState(reorderStops.bind(null, locale), INITIAL_STATE);
  const contents = new Map(stops.map((stop) => [stop.id, stop.content]));
  const changed = order.some((id, index) => stops[index]?.id !== id);

  function move(from: number, to: number) {
    const next = [...order];
    next.splice(to, 0, ...next.splice(from, 1));
    setOrder(next);
  }

  return (
    <div className="space-y-3">
      <ol className="divide-y divide-slate-100">
        {order.map((id, index) => (
          <li key={id} className="flex gap-3 py-3">
            <div className="flex flex-col items-center gap-1">
              <button
                type="button"
                aria-label={`${t.moveUp} ${String(index + 1)}`}
                disabled={index === 0}
                onClick={() => {
                  move(index, index - 1);
                }}
                className={MOVE_CLASS}
              >
                ↑
              </button>
              <span className="text-xs font-bold tabular-nums text-slate-600">{index + 1}</span>
              <button
                type="button"
                aria-label={`${t.moveDown} ${String(index + 1)}`}
                disabled={index === order.length - 1}
                onClick={() => {
                  move(index, index + 1);
                }}
                className={MOVE_CLASS}
              >
                ↓
              </button>
            </div>
            <div className="min-w-0 flex-1">{contents.get(id)}</div>
          </li>
        ))}
      </ol>
      {changed ? (
        <form action={save}>
          <input type="hidden" name="routeId" value={routeId} />
          <input type="hidden" name="stopIds" value={order.join()} />
          <button type="submit" disabled={saving} className={BUTTON_CLASS}>
            {t.saveOrder}
          </button>
        </form>
      ) : null}
      {state.error === null ? null : (
        <p role="alert" className="text-sm font-medium text-red-700">
          {apiErrorMessage(state.error, locale)}
        </p>
      )}
    </div>
  );
}
