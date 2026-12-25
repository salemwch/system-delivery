import type { AccountRef } from "./ledger.js";

/** The accounts COD cash moves through, named once so no caller misspells one. */

export function driverCash(driverId: string): AccountRef {
  return { ownerType: "DRIVER", ownerId: driverId, accountType: "DRIVER_CASH" };
}

export function hubCash(hubId: string): AccountRef {
  return { ownerType: "HUB", ownerId: hubId, accountType: "HUB_CASH" };
}

/** What is owed for a parcel. With no merchant on it, it accrues to the courier. */
export function merchantPayable(merchantId: string | null, tenantId: string): AccountRef {
  return merchantId === null
    ? { ownerType: "TENANT", ownerId: tenantId, accountType: "MERCHANT_PAYABLE" }
    : { ownerType: "MERCHANT", ownerId: merchantId, accountType: "MERCHANT_PAYABLE" };
}

export function tenantAccount(
  tenantId: string,
  accountType: "BANK" | "PLATFORM_REVENUE" | "WRITE_OFF",
): AccountRef {
  return { ownerType: "TENANT", ownerId: tenantId, accountType };
}
