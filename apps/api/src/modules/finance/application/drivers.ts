import { sql } from "drizzle-orm";

import type { TenantTransaction } from "../../../shared/database/index.js";
import { ForbiddenError, NotFoundError } from "../../../shared/errors/index.js";

export interface DriverIdentity {
  readonly id: string;
  /** The login behind this driver, or null when they have none. */
  readonly userId: string | null;
  readonly fullName: string;
  readonly employeeCode: string;
}

/**
 * The driver whose cash is being handled.
 *
 * Read with SQL rather than through `fleet`: this is the RLS-filtered read any
 * module may do, for three columns, not a dependency on another context.
 */
export async function driverOrThrow(
  tx: TenantTransaction,
  driverId: string,
): Promise<DriverIdentity> {
  const rows = await tx.execute<{
    id: string;
    user_id: string | null;
    full_name: string;
    employee_code: string;
  }>(sql`select id, user_id, full_name, employee_code from drivers where id = ${driverId}`);
  const row = rows[0];
  if (row === undefined) {
    throw new NotFoundError("Driver");
  }
  return {
    id: row.id,
    userId: row.user_id,
    fullName: row.full_name,
    employeeCode: row.employee_code,
  };
}

/**
 * The driver behind this login (I26). Never a driver named by the request: that
 * is how one driver would read, or hand over, a colleague's cash.
 */
export async function driverOfLogin(tx: TenantTransaction, userId: string): Promise<string> {
  const rows = await tx.execute<{ id: string }>(
    sql`select id from drivers where user_id = ${userId}`,
  );
  const id = rows[0]?.id;
  if (id === undefined) {
    throw new ForbiddenError("This login is not linked to a driver.");
  }
  return id;
}

/**
 * Nobody counts, resolves or writes off the cash they are carrying themselves
 * (docs/05 §7: "not the submitting driver"). Checked on the login behind the
 * driver, so an owner who also drives is stopped too.
 */
export function assertNotOwnCash(driver: DriverIdentity, actorUserId: string): void {
  if (driver.userId === actorUserId) {
    throw new ForbiddenError("Someone else must do this: it is your own cash.");
  }
}
