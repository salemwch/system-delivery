import { z } from "zod";

/**
 * Finance command DTOs (docs/05-api-contracts.md). Validated at the boundary with
 * Zod in strict mode — unknown properties are rejected. Money is carried as bigint
 * minor units end-to-end (never a float), the amount + currency always paired.
 */

/** A non-negative integer amount in minor units, carried as bigint. */
const amountMinor = z
  .union([
    z.number().int().nonnegative(),
    z.string().regex(/^\d+$/u, "must be a whole amount"),
    // Idempotent under a second parse — see the note in shipment/domain/dtos.ts.
    // The controller pipe and the service both apply these schemas, and a
    // type-changing transform that cannot re-accept its own output breaks the
    // endpoint outright.
    z.bigint().nonnegative(),
  ])
  .transform((value) => BigInt(value));

const currencyCode = z
  .string()
  .trim()
  .length(3, "must be a 3-letter ISO 4217 currency code")
  .transform((value) => value.toUpperCase());

/** Driver → hub: the driver declares what they are handing over (domain §3.13). */
export const submitRemittanceSchema = z.strictObject({
  driverId: z.uuid(),
  hubId: z.uuid(),
  declaredAmountMinor: amountMinor,
  currency: currencyCode,
  /**
   * What the phone believes it is handing over. Kept for comparison only: the
   * parcels a handover covers are the ones recorded with this driver, and the
   * expected amount comes from the ledger.
   */
  shipmentIds: z.array(z.uuid()).max(1000).optional(),
  /** Required when declaring more than expected (domain §3.13 rule 5). */
  notes: z.string().trim().min(1).max(2000).optional(),
  idempotencyKey: z.uuid().optional(),
});
export type SubmitRemittanceDto = z.infer<typeof submitRemittanceSchema>;

/** Hub operator: counts the cash and confirms. Variance needs a reason (rule 3). */
export const confirmRemittanceSchema = z.strictObject({
  countedAmountMinor: amountMinor,
  varianceReason: z.string().trim().min(1).max(2000).optional(),
  notes: z.string().trim().min(1).max(2000).optional(),
});
export type ConfirmRemittanceDto = z.infer<typeof confirmRemittanceSchema>;

/** Hub operator: flags a submitted remittance for investigation instead of confirming. */
export const disputeRemittanceSchema = z.strictObject({
  reason: z.string().trim().min(1).max(2000),
  /** What the counter has in hand, when it was counted. Provisional until resolved. */
  countedAmountMinor: amountMinor.optional(),
});
export type DisputeRemittanceDto = z.infer<typeof disputeRemittanceSchema>;

/** Finance closes a disputed handover with the amount that was really there. */
export const resolveRemittanceSchema = z.strictObject({
  countedAmountMinor: amountMinor,
  resolution: z.string().trim().min(1).max(2000),
});

/** A real calendar day, YYYY-MM-DD: "2026-02-30" is refused here, not by Postgres. */
const isoDate = z.iso.date("must be an ISO date (YYYY-MM-DD)");

const pageQuery = {
  limit: z.coerce.number().int().min(1).max(200).optional(),
  cursor: z.uuid().optional(),
};

/** `OPEN` is the hub's queue: everything not yet posted to the ledger. */
export const listRemittancesSchema = z.strictObject({
  ...pageQuery,
  status: z.enum(["OPEN", "SUBMITTED", "CONFIRMED", "DISPUTED", "RESOLVED"]).optional(),
  driverId: z.uuid().optional(),
  hubId: z.uuid().optional(),
  /** Submitted on these days, in the courier's own timezone. */
  from: isoDate.optional(),
  to: isoDate.optional(),
});

/** The currency defaults to the tenant's own (domain §3.13 rule 7). */
export const currencyQuerySchema = z.strictObject({ currency: currencyCode.optional() });

export const reconciliationQuerySchema = z.strictObject({
  /** Defaults to today, in the courier's own timezone. */
  date: isoDate.optional(),
  currency: currencyCode.optional(),
});

/**
 * Closes a difference no handover will: a shortage the courier forgives, or a
 * surplus nobody can explain. Never a way to move collected cash.
 */
export const adjustDriverCashSchema = z.strictObject({
  direction: z.enum(["SHORTAGE", "SURPLUS"]),
  amountMinor: amountMinor.refine((value) => value > 0n, "must be greater than zero"),
  currency: currencyCode.optional(),
  reason: z.string().trim().min(1).max(2000),
  idempotencyKey: z.uuid(),
});

/** Finance drafts a merchant settlement for a period. Gross is computed, not given. */
export const createSettlementSchema = z
  .strictObject({
    merchantId: z.uuid(),
    periodFrom: isoDate,
    periodTo: isoDate,
    currency: currencyCode,
    deliveryFeesMinor: amountMinor.optional(),
  })
  .refine((dto) => dto.periodTo >= dto.periodFrom, {
    message: "periodTo must not be before periodFrom",
    path: ["periodTo"],
  });
export type CreateSettlementDto = z.infer<typeof createSettlementSchema>;

export const listSettlementsSchema = z.strictObject({
  ...pageQuery,
  status: z.enum(["DRAFT", "APPROVED", "PAID", "DISPUTED", "CANCELLED"]).optional(),
  merchantId: z.uuid().optional(),
});

export const listEligibleSchema = z.strictObject({
  ...pageQuery,
  currency: currencyCode.optional(),
});

export const listSettlementShipmentsSchema = z.strictObject(pageQuery);

/** Finance records a settlement as paid (the ledger posts here, not on approval). */
export const markSettlementPaidSchema = z.strictObject({
  paymentMethod: z.enum(["BANK_TRANSFER", "CHEQUE", "CASH"]),
  paymentReference: z.string().trim().min(1).max(200).optional(),
});
export type MarkSettlementPaidDto = z.infer<typeof markSettlementPaidSchema>;

// ── Invoicing ────────────────────────────────────────────────────────────────

/**
 * An amount in MINOR UNITS.
 *
 * Accepts a number, a digit string, or a bigint and normalises to bigint. The
 * three-branch union is the same defence as `amountMinor` in the shipment DTOs:
 * a schema parsed twice (once by the controller pipe, once by the service) sees
 * a bigint the second time, and a union without that branch fails with
 * INVALID_UNION on every HTTP request while every direct-call test passes.
 */
const invoiceAmountMinor = z
  .union([
    z.number().int().nonnegative(),
    z.string().regex(/^\d+$/u, "must be a whole amount"),
    z.bigint().nonnegative(),
  ])
  .transform((value) => BigInt(value));

const invoiceLineInput = z.strictObject({
  description: z.string().trim().min(1, "description is required").max(500),
  quantity: z.number().int().min(1).max(1_000_000),
  unitPriceMinor: invoiceAmountMinor,
});

export const createInvoiceSchema = z
  .strictObject({
    merchantId: z.uuid(),
    periodFrom: isoDate,
    periodTo: isoDate,
    currency: z
      .string()
      .trim()
      .length(3)
      .transform((value) => value.toUpperCase()),
    /** Optional: a draft may be opened empty and filled in afterwards. */
    lines: z.array(invoiceLineInput).max(500).optional(),
    notes: z.string().trim().max(2000).optional(),
  })
  .refine((value) => value.periodTo >= value.periodFrom, {
    path: ["periodTo"],
    message: "periodTo must not be before periodFrom",
  });

export const addInvoiceLineSchema = z.strictObject({
  /** Replaces every line: positions are contiguous, so a partial edit renumbers. */
  lines: z.array(invoiceLineInput).min(1).max(500),
});

export const createCreditNoteSchema = z.strictObject({
  correctsInvoiceId: z.uuid(),
  /** Omitted credits the original in full, which is the common case. */
  lines: z.array(invoiceLineInput).max(500).optional(),
  reason: z.string().trim().min(1).max(2000).optional(),
});

export const listInvoicesSchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(200).optional(),
  cursor: z.uuid().optional(),
  status: z.enum(["DRAFT", "ISSUED", "PAID", "CANCELLED"]).optional(),
  kind: z.enum(["INVOICE", "CREDIT_NOTE"]).optional(),
  merchantId: z.uuid().optional(),
});

export const updateBillingSettingsSchema = z
  .strictObject({
    /** Basis points: 1900 = 19.00%. */
    vatRateBp: z.number().int().min(0).max(10_000).optional(),
    stampDutyMinor: invoiceAmountMinor.optional(),
    legalName: z.string().trim().min(1).max(200).nullable().optional(),
    taxIdentifier: z.string().trim().min(1).max(50).nullable().optional(),
    legalAddress: z.string().trim().min(1).max(500).nullable().optional(),
    paymentTermsDays: z.number().int().min(0).max(365).optional(),
    /** How long a driver may hold collected cash before it is overdue. */
    remittanceSlaHours: z.number().int().min(1).max(720).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "at least one field must be provided",
  });
