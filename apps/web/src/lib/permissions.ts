/**
 * Permission constants matching the API's identity/domain/permissions.ts.
 *
 * Used for UI conditional rendering — which nav items, buttons, and fields to
 * show. This is cosmetic only; the API enforces the real boundary.
 */

export const P = {
  SHIPMENT_READ: "shipment:read",
  SHIPMENT_CREATE: "shipment:create",
  SHIPMENT_ASSIGN: "shipment:assign",
  SHIPMENT_CANCEL: "shipment:cancel",
  SHIPMENT_DELIVER: "shipment:deliver",
  SHIPMENT_FAIL: "shipment:fail",
  SHIPMENT_LABEL: "shipment:label",
  SHIPMENT_OVERRIDE: "shipment:override_status",
  /** Decide a requested parcel change. Holding it applies your own on the spot. */
  SHIPMENT_AMEND_APPROVE: "shipment:amend_approve",
  SHIPMENT_UPDATE: "shipment:update",

  PICKUP_READ: "pickup:read",
  PICKUP_CREATE: "pickup:create",
  /** Take the request on: REQUESTED → ACCEPTED. The step before anyone can claim it. */
  PICKUP_ACCEPT: "pickup:accept",
  /** Take a collection run for oneself. Never names anyone else — see PICKUP_ASSIGN. */
  PICKUP_CLAIM: "pickup:claim",
  /** Name who will go. Held by dispatch, deliberately not by a commercial. */
  PICKUP_ASSIGN: "pickup:assign",
  PICKUP_COLLECT: "pickup:collect",

  MERCHANT_READ: "merchant:read",
  MERCHANT_CREATE: "merchant:create",
  MERCHANT_UPDATE: "merchant:update",
  /** Mint the merchant's portal login. Held by OWNER and COMMERCIAL only. */
  MERCHANT_ONBOARD: "merchant:onboard",
  /** Move an account between commercials. OWNER only. */
  MERCHANT_ASSIGN_MANAGER: "merchant:assign_manager",
  /** Decide a merchant application. Separate from creating one outright. */
  MERCHANT_DECIDE_APPLICATION: "merchant:decide_application",

  RECIPIENT_READ: "recipient:read",
  RECIPIENT_UPDATE: "recipient:update",
  RECIPIENT_BLOCK: "recipient:block",

  /** Decide a driver pin correction held for moving more than 2 km. Never a driver. */
  ADDRESS_REVIEW: "address:review",

  ROUTE_READ: "route:read",
  ROUTE_CREATE: "route:create",
  ROUTE_PUBLISH: "route:publish",
  ROUTE_OPTIMIZE: "route:optimize",

  DRIVER_READ: "driver:read",
  DRIVER_CREATE: "driver:create",
  DRIVER_UPDATE: "driver:update",
  DRIVER_LOCATION_LIVE: "driver:location:read_live",

  VEHICLE_READ: "vehicle:read",
  VEHICLE_MANAGE: "vehicle:manage",

  HUB_READ: "hub:read",
  HUB_MANAGE: "hub:manage",

  MANIFEST_READ: "manifest:read",
  MANIFEST_SEAL: "manifest:seal",
  MANIFEST_RECEIVE: "manifest:receive",

  COD_READ_AMOUNT: "cod:read_amount",
  /** Hand cash over. Drivers hold it for themselves; an owner can record it for one. */
  COD_COLLECT: "cod:collect",
  /** Count a handover at the counter. */
  COD_REMIT_RECEIVE: "cod:remit_receive",
  LEDGER_READ: "ledger:read",
  /** Close a disputed handover or write a difference off. Finance's call, not the counter's. */
  LEDGER_ADJUST: "ledger:adjust",
  SETTLEMENT_READ: "settlement:read",
  SETTLEMENT_DRAFT: "settlement:draft",
  /** Never the person who drafted it: the API refuses that. */
  SETTLEMENT_APPROVE: "settlement:approve",
  SETTLEMENT_MARK_PAID: "settlement:mark_paid",

  INVOICE_READ: "invoice:read",

  INVENTORY_READ: "inventory:read",
  INVENTORY_MANAGE: "inventory:manage",

  EXPENSE_READ: "expense:read",
  EXPENSE_RECORD: "expense:record",
  /** Posts the ledger transaction. Never the same person as the recorder. */
  EXPENSE_APPROVE: "expense:approve",

  SUPPORT_READ: "support:read",
  SUPPORT_WRITE: "support:write",
  /** Assign, recategorise, close, and write internal notes. Never a merchant. */
  SUPPORT_MANAGE: "support:manage",

  /** Internal remarks. Staff-only — no MERCHANT or COMMERCIAL holds either. */
  NOTE_READ: "note:read",
  NOTE_MANAGE: "note:manage",

  COMPLAINT_READ: "complaint:read",
  COMPLAINT_CREATE: "complaint:create",
  COMPLAINT_ASSIGN: "complaint:assign",
  COMPLAINT_RESOLVE: "complaint:resolve",

  USER_READ: "user:read",
  USER_MANAGE: "user:manage",

  AUDIT_READ: "audit:read",
  FEATURE_MANAGE: "feature:manage",
  TENANT_UPDATE: "tenant:update",
} as const;

/**
 * Nav sections and what opens each: one permission, or a list where any will do.
 * A hub operator reaches Finance for the cash counter without reading the ledger.
 */
export const NAV_GATES = {
  dashboard: null,
  shipments: P.SHIPMENT_READ,
  documents: P.SHIPMENT_LABEL,
  import: P.SHIPMENT_CREATE,
  dispatch: P.ROUTE_READ,
  fleet: P.DRIVER_READ,
  network: P.HUB_READ,
  merchants: P.MERCHANT_READ,
  recipients: P.RECIPIENT_READ,
  applications: P.MERCHANT_READ,
  amendments: P.SHIPMENT_READ,
  corrections: P.ADDRESS_REVIEW,
  pickups: P.PICKUP_READ,
  custody: P.MANIFEST_READ,
  inventory: P.INVENTORY_READ,
  finance: [P.LEDGER_READ, P.COD_REMIT_RECEIVE],
  support: P.SUPPORT_READ,
  reports: P.SHIPMENT_READ,
  remarks: P.NOTE_READ,
  complaints: P.COMPLAINT_READ,
  users: P.USER_READ,
  settings: P.FEATURE_MANAGE,
  audit: P.AUDIT_READ,
} as const satisfies Record<string, string | readonly string[] | null>;

/** Whether someone holding these permissions may open a section. */
export function mayOpen(
  permissions: readonly string[],
  gate: string | readonly string[] | null,
): boolean {
  if (gate === null) {
    return true;
  }
  const accepted = typeof gate === "string" ? [gate] : gate;
  return accepted.some((permission) => permissions.includes(permission));
}
