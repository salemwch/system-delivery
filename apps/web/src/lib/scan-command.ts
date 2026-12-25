import { randomUUID } from "node:crypto";

import { z } from "zod";

import { apiFetch } from "./api";
import type { FormState } from "./form-state";
import { invalid, runCommand } from "./run-command";
import { requiredText } from "./schemas";

/** One scanned label, sent as it is read. A scanner may type it in lower case. */
const label = requiredText(100).transform((value) => value.toUpperCase());

/** What a scan is recorded against (a manifest, a hub, a pickup), and the label. */
export function readScan(id: string, code: string) {
  return z.object({ id: z.uuid(), code: label }).safeParse({ id, code });
}

/** Records one label against something already on screen. */
export async function sendScan(
  locale: string,
  id: string,
  code: string,
  path: (id: string) => string,
): Promise<FormState> {
  const parsed = readScan(id, code);
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const state = await runCommand(locale, () =>
    apiFetch(path(parsed.data.id), {
      method: "POST",
      body: { idempotencyKey: randomUUID(), trackingNumber: parsed.data.code },
    }),
  );
  // Its container is on screen, so what was not found is the parcel.
  return state.error === "NOT_FOUND" ? { ...state, error: "SHIPMENT_NOT_FOUND" } : state;
}
