"use client";

import { useId, useRef, useState } from "react";

import { BUTTON_CLASS, INPUT_CLASS } from "@/components/ui";
import { apiErrorMessage } from "@/lib/api-errors";
import { translate } from "@/lib/copy";
import { CUSTODY } from "@/lib/custody-copy";
import type { FormState } from "@/lib/form-state";
import type { Locale } from "@/lib/i18n";

interface Line {
  readonly key: number;
  readonly code: string;
  /** Undefined while it is on its way, null once accepted. */
  readonly error?: string | null;
}

const SHOWN = 8;

/**
 * Where a barcode scanner writes. It types a label and presses Enter, faster
 * than the server answers, so the box empties at once and each label gets its
 * own line, with its own answer, whatever order they come back in.
 */
export function ScanBox({
  scan,
  locale,
}: {
  scan: (code: string) => Promise<FormState>;
  locale: Locale;
}) {
  const t = translate(CUSTODY, locale);
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [lines, setLines] = useState<readonly Line[]>([]);

  async function record(code: string) {
    const key = performance.now();
    setLines((before) => [{ key, code }, ...before].slice(0, SHOWN));
    let error: string | null;
    try {
      ({ error } = await scan(code));
    } catch {
      // The console itself was not reached: nothing was recorded, scan it again.
      error = "UNAVAILABLE";
    }
    setLines((before) => before.map((line) => (line.key === key ? { ...line, error } : line)));
  }

  return (
    <div className="space-y-3">
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          const code = input.current?.value.trim() ?? "";
          if (input.current !== null) {
            input.current.value = "";
            input.current.focus();
          }
          if (code !== "") {
            void record(code);
          }
        }}
      >
        <div className="min-w-64 flex-1">
          <label htmlFor={id} className="block text-sm font-medium text-slate-800">
            {t.scan}
          </label>
          <p id={`${id}-hint`} className="mt-0.5 mb-1 text-xs text-slate-600">
            {t.scanHint}
          </p>
          <input
            ref={input}
            id={id}
            aria-describedby={`${id}-hint`}
            autoFocus
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={100}
            className={`${INPUT_CLASS} ltr-isolate font-mono`}
          />
        </div>
        <button type="submit" className={BUTTON_CLASS}>
          {t.record}
        </button>
      </form>
      <ul aria-live="polite" className="divide-y divide-slate-100">
        {lines.map((line) => (
          <li key={line.key} className="flex flex-wrap items-center gap-x-3 py-2 text-sm">
            <span className="ltr-isolate font-mono">{line.code}</span>
            {line.error === undefined ? (
              <span className="text-slate-600">…</span>
            ) : line.error === null ? (
              <span className="font-medium text-emerald-700">{t.accepted}</span>
            ) : (
              <span className="font-medium text-red-700">
                {apiErrorMessage(line.error, locale)}
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
