import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { labelOf, optionsOf } from "../src/lib/labels";
import type { LabelKind } from "../src/lib/labels";

/**
 * The API's own lists, read from its source.
 *
 * ⚠️ This is the point of the test. The console used to label PICKUP_ASSIGNED
 * and FAILED_ATTEMPT, two statuses the API has never sent, while the real
 * ASSIGNED and ATTEMPT_FAILED reached the screen as raw codes. A test that
 * repeated the console's own list agreed with it.
 */
function valuesIn(file: string, constant: string): string[] {
  const source = readFileSync(new URL(`../../api/src/modules/${file}`, import.meta.url), "utf8");
  const start = source.indexOf(`export const ${constant} = [`);
  const list = source.slice(start, source.indexOf("] as const", start));
  return [...list.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gmu, "").matchAll(/"([^"]+)"/gu)].map(
    (match) => match[1] ?? "",
  );
}

const SOURCES: readonly (readonly [LabelKind, string, string])[] = [
  ["shipment", "shipment/domain/shipment-status.ts", "SHIPMENT_STATUSES"],
  ["shipmentEvent", "shipment/domain/shipment-status.ts", "SHIPMENT_EVENT_TYPES"],
  ["route", "dispatch/domain/route-status.ts", "ROUTE_STATUSES"],
  ["stop", "dispatch/domain/route-status.ts", "ROUTE_STOP_STATUSES"],
  ["stopType", "dispatch/domain/route-status.ts", "ROUTE_STOP_TYPES"],
  ["manifest", "custody/domain/manifest-status.ts", "MANIFEST_STATUSES"],
  ["manifestType", "custody/domain/manifest-status.ts", "MANIFEST_TYPES"],
  ["pickup", "pickup/domain/pickup-status.ts", "PICKUP_STATUSES"],
  ["complaint", "complaint/domain/complaint-status.ts", "COMPLAINT_STATUSES"],
  ["complaintType", "complaint/domain/complaint-status.ts", "COMPLAINT_TYPES"],
  ["ticket", "support/domain/dtos.ts", "TICKET_STATUSES"],
];

describe("labelOf", () => {
  it.each(SOURCES)("names every %s value the API can send", (kind, file, constant) => {
    const values = valuesIn(file, constant);
    expect(values.length).toBeGreaterThan(1);
    for (const value of values) {
      for (const locale of ["ar", "fr", "en"] as const) {
        expect(labelOf(kind, value, locale), `${kind} ${value} ${locale}`).not.toBe(value);
      }
    }
  });

  it("shows an unknown code rather than nothing", () => {
    expect(labelOf("shipment", "SOMETHING_NEW", "fr")).toBe("SOMETHING_NEW");
  });
});

describe("optionsOf", () => {
  it("offers every value with its translated name", () => {
    expect(optionsOf("paymentMethod", "fr")).toEqual([
      { value: "BANK_TRANSFER", label: "Virement" },
      { value: "CHEQUE", label: "Chèque" },
      { value: "CASH", label: "Espèces" },
    ]);
  });
});
