/**
 * Defaults for a tenant that has never opened the billing settings.
 *
 * Carries the same SHAPE as a stored row, nulls included. A narrower object
 * would force every consumer to branch on whether the row exists — and the
 * document renderer, the response mapper and the party snapshot would each
 * invent their own way of doing it.
 */
export const FALLBACK_SETTINGS = {
  vatRateBp: 1900,
  stampDutyMinor: 1000n,
  paymentTermsDays: 30,
  remittanceSlaHours: 24,
  legalName: null,
  taxIdentifier: null,
  legalAddress: null,
} as const;
