"use server";

import { randomUUID } from "node:crypto";

import { z } from "zod";

import { ApiError, apiFetch } from "./api";
import { parseCsv } from "./csv";
import { INITIAL_IMPORT_STATE } from "./import-state";
import type { ImportRowError, ImportState } from "./import-state";
import { fetchCities, resolveCities } from "./queries";
import { amountMinor, phoneNumber, requiredText } from "./schemas";

/**
 * Bulk shipment import from a CSV a merchant exported.
 *
 * The API caps a batch at 100 and reports each row independently — one bad
 * barcode never discards ninety-nine good ones. This action preserves that:
 * the result lists every failure with its ROW NUMBER, because "17 succeeded,
 * 3 failed" without saying which three is not a usable answer when the file
 * has 100 lines.
 */

/** What `POST /v1/shipments/bulk` accepts in one call. */
const MAX_ROWS = 100;

/** The columns we read. Anything else in the file is ignored, not rejected. */
const COLUMNS = [
  "recipientName",
  "recipientPhone",
  "address",
  "city",
  "codAmount",
  "weightGrams",
  "parcelCount",
  "reference",
] as const;

const wholeNumber = (max: number) =>
  z.coerce.number({ error: "format" }).int("format").min(0, "format").max(max, "format");

/** Every message is a code the form translates, never a sentence. */
const rowSchema = (exponent: number) =>
  z.object({
    recipientName: requiredText(200),
    recipientPhone: phoneNumber,
    address: requiredText(500),
    city: z.string().max(200, "format").optional(),
    codAmount: amountMinor(exponent).optional(),
    weightGrams: wholeNumber(1_000_000).optional(),
    parcelCount: wholeNumber(100).optional(),
    reference: z.string().max(200, "format").optional(),
  });

interface BulkResult {
  readonly succeeded: number;
  readonly failed: number;
  readonly results: readonly {
    readonly index: number;
    readonly success: boolean;
    readonly error: string | null;
    readonly code: string | null;
    readonly shipment: { readonly id: string } | null;
  }[];
}

export async function importShipments(
  merchantId: string,
  currencyExponent: number,
  _previous: ImportState,
  formData: FormData,
): Promise<ImportState> {
  const csv = formData.get("csv");
  const delimiter = formData.get("delimiter") === ";" ? ";" : ",";
  if (typeof csv !== "string" || csv.trim() === "") {
    return { ...INITIAL_IMPORT_STATE, error: "validation", fieldErrors: { csv: "required" } };
  }

  const table = parseCsv(csv, delimiter);
  if (table.rows.length === 0) {
    return { ...INITIAL_IMPORT_STATE, error: "emptyFile", fieldErrors: {} };
  }
  if (table.rows.length > MAX_ROWS) {
    return { ...INITIAL_IMPORT_STATE, error: "tooManyRows", fieldErrors: {} };
  }

  const missing = REQUIRED_COLUMNS.filter((column) => !table.headers.includes(column));
  if (missing.length > 0) {
    return {
      ...INITIAL_IMPORT_STATE,
      error: "missingColumns",
      fieldErrors: { csv: missing.join(", ") },
    };
  }

  // Validate EVERY row before sending any. A file half-imported and half
  // rejected leaves the merchant reconciling two systems by hand; refusing the
  // whole file with line numbers is recoverable in one edit.
  const schema = rowSchema(currencyExponent);
  const items: { idempotencyKey: string; data: unknown }[] = [];
  const rowErrors: ImportRowError[] = [];
  /** Destination city per line, so an unserved one can be reported by line. */
  const cityLines: { line: number; city: string }[] = [];

  for (const [index, cells] of table.rows.entries()) {
    const record = Object.fromEntries(
      COLUMNS.map((column) => [column, valueOf(table.headers, cells, column)]),
    );
    const parsed = schema.safeParse(record);
    // +2: one for the header line, one because humans count from 1.
    const line = index + 2;

    if (!parsed.success) {
      const [issue] = parsed.error.issues;
      const column = String(issue?.path[0] ?? "");
      // A missing cell fails as "not a string", which says nothing to a person.
      const code = valueOf(table.headers, cells, column) === undefined ? "required" : "format";
      rowErrors.push({ line, code, detail: column });
      continue;
    }

    if (parsed.data.city !== undefined) {
      cityLines.push({ line, city: parsed.data.city });
    }

    const address = {
      rawInput: [parsed.data.address, parsed.data.city].filter(Boolean).join(", "),
      countryCode: "TN",
      ...(parsed.data.city === undefined ? {} : { city: parsed.data.city }),
    };

    items.push({
      idempotencyKey: randomUUID(),
      data: {
        idempotencyKey: randomUUID(),
        merchantId,
        recipientName: parsed.data.recipientName,
        recipientPhone: parsed.data.recipientPhone,
        // No sender: the API takes the name, phone and return address from the
        // merchant's own record.
        destination: address,
        currency: "TND",
        codAmountMinor: parsed.data.codAmount ?? "0",
        source: "CSV",
        ...(parsed.data.reference === undefined
          ? {}
          : { externalReference: parsed.data.reference }),
        ...(parsed.data.weightGrams === undefined ? {} : { weightGrams: parsed.data.weightGrams }),
        ...(parsed.data.parcelCount === undefined ? {} : { parcelCount: parsed.data.parcelCount }),
      },
    });
  }

  if (rowErrors.length > 0) {
    return { ...INITIAL_IMPORT_STATE, error: "rowErrors", failed: rowErrors.length, rowErrors };
  }

  const coverage = await unservedRows(cityLines);
  if (coverage.length > 0) {
    return {
      ...INITIAL_IMPORT_STATE,
      error: "unservedCities",
      failed: coverage.length,
      rowErrors: coverage,
    };
  }

  try {
    const result = await apiFetch<BulkResult>("/v1/shipments/bulk", {
      method: "POST",
      idempotencyKey: randomUUID(),
      body: { items },
    });
    return {
      error: result.failed > 0 ? "partial" : null,
      fieldErrors: {},
      succeeded: result.succeeded,
      failed: result.failed,
      rowErrors: result.results
        .filter((row) => !row.success)
        .map((row) => ({
          line: row.index + 2,
          code: row.code ?? "UNKNOWN",
          detail: "",
        })),
      created: result.results.flatMap((row) => (row.shipment === null ? [] : [row.shipment.id])),
    };
  } catch (error) {
    if (error instanceof ApiError) {
      return { ...INITIAL_IMPORT_STATE, error: error.code, fieldErrors: error.fieldErrors };
    }
    throw error;
  }
}

/** Without these there is nothing to deliver, or nobody to deliver it to. */
const REQUIRED_COLUMNS = ["recipientName", "recipientPhone", "address"] as const;

/**
 * Lines bound for a city the courier does not serve.
 *
 * Checked BEFORE anything is created: a parcel addressed to a city with no
 * tariff has no price and no route, and it is far cheaper to fix in the
 * spreadsheet the merchant still has open than at the hub three days later.
 *
 * ⚠️ Skipped entirely when the tenant has not configured a coverage list. A
 * courier who has never opened Paramètres → Villes must not have every import
 * refused by a feature they have not adopted, so the empty list means "no
 * opinion", not "nothing is served".
 *
 * The happy path costs ONE request: the coverage-configured check runs only
 * after something has already failed to match.
 */
async function unservedRows(
  cityLines: readonly { line: number; city: string }[],
): Promise<ImportRowError[]> {
  const names = [...new Set(cityLines.map((entry) => entry.city))];
  if (names.length === 0) {
    return [];
  }

  const { unmatched } = await resolveCities(names);
  if (unmatched.length === 0) {
    return [];
  }

  const configured = await fetchCities(null, { active: "true" });
  if (configured.data.length === 0) {
    return [];
  }

  const unserved = new Set(unmatched);
  return cityLines
    .filter((entry) => unserved.has(entry.city))
    .map((entry) => ({ line: entry.line, code: "unservedCity", detail: entry.city }));
}

function valueOf(
  headers: readonly string[],
  cells: readonly string[],
  column: string,
): string | undefined {
  const index = headers.indexOf(column);
  if (index === -1) {
    return undefined;
  }
  const value = cells[index]?.trim();
  return value === undefined || value === "" ? undefined : value;
}
