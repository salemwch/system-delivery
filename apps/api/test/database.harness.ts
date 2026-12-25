import path from "node:path";

import postgres from "postgres";
import type { Sql, TransactionSql } from "postgres";

import type { FeatureKey } from "../src/modules/platform/domain/feature-keys.js";
import {
  DEFAULT_FAILURE_REASONS,
  DEFAULT_SLA_TEMPLATES,
  DEFAULT_WORKING_WEEK,
} from "../src/modules/platform/domain/operating-defaults.js";
import { runMigrations } from "../src/shared/database/migrator.js";
import { env } from "./test-services.js";

/**
 * Integration-test database harness.
 *
 * Tests run against a REAL PostgreSQL with the real extensions, roles, and
 * Row-Level Security policies. This is not negotiable: RLS cannot be verified
 * against a mock or an SQLite substitute, and RLS is the platform's primary
 * defence against cross-tenant data exposure.
 *
 * Two ways to provide that database:
 *   - TEST_DATABASE_URL / DATABASE_URL and their siblings set (local dev) — used
 *     directly. Fast.
 *   - Otherwise `global-setup.ts` starts one disposable container for the whole
 *     run. Hermetic, and what CI does.
 */

export interface TestDatabase {
  /** Connected as dp_app — NO BYPASSRLS. What the application uses. */
  readonly app: Sql;
  /** Connected as dp_migrator — owns the schema. Used only for fixtures. */
  readonly migrator: Sql;
  /** Connected as dp_relay — cross-tenant on `outbox` only. What the relay uses. */
  readonly relay: Sql;
  readonly appUrl: string;
  readonly migratorUrl: string;
  readonly relayUrl: string;
  close(): Promise<void>;
}

const MIGRATIONS_DIR = path.resolve(import.meta.dirname, "../migrations");

export async function createTestDatabase(): Promise<TestDatabase> {
  const appUrl = env("TEST_DATABASE_URL") ?? env("DATABASE_URL");
  const migratorUrl = env("TEST_MIGRATION_DATABASE_URL") ?? env("MIGRATION_DATABASE_URL");
  const relayUrl = env("TEST_RELAY_DATABASE_URL") ?? env("RELAY_DATABASE_URL");
  if (appUrl === undefined || migratorUrl === undefined || relayUrl === undefined) {
    throw new Error("No test database is configured: test/global-setup.ts did not run");
  }

  const migrator = postgres(migratorUrl, { max: 1, onnotice: () => undefined });
  const app = postgres(appUrl, { max: 2, prepare: false, onnotice: () => undefined });
  const relay = postgres(relayUrl, { max: 4, prepare: false, onnotice: () => undefined });

  await runMigrations(migrator, MIGRATIONS_DIR);

  return {
    app,
    migrator,
    relay,
    appUrl,
    migratorUrl,
    relayUrl,
    async close() {
      await app.end({ timeout: 5 });
      await relay.end({ timeout: 5 });
      await migrator.end({ timeout: 5 });
    },
  };
}

/**
 * Runs a raw query with tenant context bound.
 *
 * Required for ANY direct read of a tenant-scoped table, even as dp_migrator:
 * those tables use FORCE ROW LEVEL SECURITY, so the owner is subject to policy
 * too and an unscoped query correctly returns zero rows. A test that forgets
 * this sees an empty result and misreads it as missing data.
 */
export async function withTenantContext<T>(
  migrator: Sql,
  tenantId: string,
  fn: (tx: TransactionSql) => Promise<T>,
): Promise<T> {
  return migrator.begin(async (tx) => {
    await tx`select set_config('app.current_tenant_id', ${tenantId}, true)`;
    return fn(tx);
  }) as Promise<T>;
}

/**
 * Creates an isolated tenant with a unique slug, returning its id.
 *
 * ⚠️ Seeds the operating-config defaults, because `TenantService.provision`
 * does. A test tenant without them behaves like no tenant production will ever
 * have — `decideReattempt` finds no `CUSTOMER_REFUSED` row, fails open, and a
 * test asserting the refusal policy passes against the wrong behaviour. The
 * defaults come from the same constants provisioning uses, so the two cannot
 * drift.
 *
 * ⚠️ ONE TRANSACTION, and that is not tidiness. Inserting the tenant and then
 * seeding it separately means a failed seed leaves a tenant row the caller never
 * received an id for — so `createdTenants.push(...)` never runs and `afterEach`
 * cannot clean it. Tests run against the DEV database, so those rows accumulate
 * there for real. Diagnosed by exactly that: 24 orphans after one broken run.
 *
 * The `set_config` is what makes the seed possible at all: the four
 * operating-config tables are FORCE RLS and `dp_migrator` owns them, and FORCE
 * binds the owner too — without a tenant context every INSERT fails its
 * WITH CHECK. It must come AFTER the tenant row exists, which is also why the
 * whole thing is one transaction rather than a scoped helper.
 */
export async function createTenant(migrator: Sql, label: string): Promise<string> {
  const suffix = Math.random().toString(36).slice(2, 10);
  return migrator.begin(async (tx) => {
    const rows = await tx<{ id: string }[]>`
      insert into tenants (name, slug, status, country_code, default_currency, default_timezone)
      values (${`Test ${label}`}, ${`test-${label}-${suffix}`}, 'ACTIVE', 'TN', 'TND', 'Africa/Tunis')
      returning id
    `;
    const row = rows[0];
    if (row === undefined) {
      throw new Error("failed to create test tenant");
    }
    await tx`select set_config('app.current_tenant_id', ${row.id}, true)`;
    await insertOperatingDefaults(tx, row.id);
    return row.id;
  });
}

/** A user account and the driver record linked to it. */
export interface DriverLogin {
  /** `users.id` — what a token's `sub` and a command's `actorId` carry. */
  readonly userId: string;
  /** `drivers.id` — what custody, routes and DRIVER_CASH are keyed on. */
  readonly driverId: string;
}

async function insertUser(tx: TransactionSql, tenantId: string, fullName: string): Promise<string> {
  const email = `user-${Math.random().toString(36).slice(2, 12)}@test.tn`;
  return insertedId(
    await tx<{ id: string }[]>`
      insert into users (tenant_id, email, password_hash, full_name, status)
      values (${tenantId}, ${email}, 'hash', ${fullName}, 'ACTIVE')
      returning id
    `,
  );
}

/** A member of staff, for what records who did it. */
export function seedStaffUser(migrator: Sql, tenantId: string): Promise<string> {
  return withTenantContext(migrator, tenantId, (tx) => insertUser(tx, tenantId, "Test Staff"));
}

/**
 * Seeds a driver who can log in: a `users` row and a `drivers` row pointing at
 * it.
 *
 * Delivery outcomes resolve the driver from the authenticated user (invariant
 * I26), so a test can no longer pass any UUID as `driverId`. The command looks
 * the driver up and refuses when there is none. One transaction, for the same
 * reason as {@link createTenant}.
 */
export async function seedDriverLogin(migrator: Sql, tenantId: string): Promise<DriverLogin> {
  const suffix = Math.random().toString(36).slice(2, 10);
  const phone = `+2162${String(Math.floor(Math.random() * 1_000_000)).padStart(6, "0")}`;
  return migrator.begin(async (tx) => {
    await tx`select set_config('app.current_tenant_id', ${tenantId}, true)`;
    const userId = await insertUser(tx, tenantId, "Test Driver");
    const drivers = await tx<{ id: string }[]>`
      insert into drivers (tenant_id, user_id, employee_code, full_name, phone, status, employment_type)
      values (${tenantId}, ${userId}, ${`D-${suffix}`}, 'Test Driver', ${phone}, 'ACTIVE', 'EMPLOYEE')
      returning id
    `;
    const driver = drivers[0];
    if (driver === undefined) {
      throw new Error("failed to seed driver");
    }
    return { userId, driverId: driver.id };
  });
}

async function insertOperatingDefaults(migrator: TransactionSql, tenantId: string): Promise<void> {
  for (const reason of DEFAULT_FAILURE_REASONS) {
    await migrator`
      insert into failure_reasons
        (tenant_id, code, labels, allows_reattempt, fault, display_order, active)
      values (${tenantId}, ${reason.code}, ${migrator.json(reason.labels)},
              ${reason.allowsReattempt}, ${reason.fault}, ${reason.displayOrder}, true)
      on conflict (tenant_id, code) do nothing
    `;
  }
  for (const day of DEFAULT_WORKING_WEEK) {
    await migrator`
      insert into working_hours (tenant_id, day_of_week, opens_at, closes_at, is_working)
      values (${tenantId}, ${day.dayOfWeek}, ${day.opensAt}::time, ${day.closesAt}::time,
              ${day.isWorking})
      on conflict (tenant_id, day_of_week) do nothing
    `;
  }
  for (const template of DEFAULT_SLA_TEMPLATES) {
    await migrator`
      insert into sla_templates
        (tenant_id, service_level, delivery_hours, reattempt_delay_hours, max_attempts)
      values (${tenantId}, ${template.serviceLevel}, ${template.deliveryHours},
              ${template.reattemptDelayHours}, ${template.maxAttempts})
      on conflict (tenant_id, service_level) do nothing
    `;
  }
}

/** Switches features on for a tenant, as its plan would. A fresh one has none. */
export async function enableFeatures(
  migrator: Sql,
  tenantId: string,
  keys: readonly FeatureKey[],
): Promise<void> {
  await withTenantContext(migrator, tenantId, async (tx) => {
    for (const key of keys) {
      await tx`insert into tenant_features (tenant_id, feature_key, enabled, source)
               values (${tenantId}, ${key}, true, 'PLAN')`;
    }
  });
}

/** An ACTIVE hub with its address: `hubs.address_id` is NOT NULL. */
export async function seedHub(
  migrator: Sql,
  tenantId: string,
  code = `H-${Math.random().toString(36).slice(2, 8)}`,
): Promise<string> {
  return insertedId(
    await withTenantContext(
      migrator,
      tenantId,
      (tx) => tx<{ id: string }[]>`
        with a as (
          insert into addresses (tenant_id, raw_input, country_code, location)
          values (${tenantId}, 'Zone industrielle, Tunis', 'TN',
                  ST_SetSRID(ST_MakePoint(10.18, 36.80), 4326)::geography)
          returning id
        )
        insert into hubs (tenant_id, code, name, type, address_id, location, timezone)
        select ${tenantId}, ${code}, 'Hub Tunis', 'SORTING_CENTER', a.id,
               ST_SetSRID(ST_MakePoint(10.18, 36.80), 4326)::geography, 'Africa/Tunis'
          from a
        returning id`,
    ),
  );
}

/** An ACTIVE merchant, straight into the table: for specs not about merchants. */
export async function seedMerchantRow(
  migrator: Sql,
  tenantId: string,
  name = "Boutique",
): Promise<string> {
  return insertedId(
    await withTenantContext(
      migrator,
      tenantId,
      (tx) => tx<{ id: string }[]>`
        insert into merchants (tenant_id, name, status)
        values (${tenantId}, ${name}, 'ACTIVE')
        returning id`,
    ),
  );
}

function insertedId(rows: readonly { id: string }[]): string {
  const row = rows[0];
  if (row === undefined) {
    throw new Error("the seed insert returned no row");
  }
  return row.id;
}

/**
 * Removes tenants created by a test run. Cascades to every tenant-scoped table.
 *
 * The `set_config` is not decoration. A custom GUC set transaction-locally
 * reverts to the EMPTY STRING when that transaction ends — not to unset — and
 * this pooled connection has usually just been used by `withTenantContext`. Any
 * policy or trigger evaluated during the cascade then runs
 * `current_setting('app.current_tenant_id', true)::uuid` against `''`, which is
 * a cast error rather than a false predicate.
 *
 * NO_TENANT is a real, valid UUID that matches nothing, so the cascade proceeds
 * and every policy simply evaluates to false. Production never hits this: every
 * request goes through `withTenant`, which always sets a genuine tenant id.
 */
export async function deleteTenants(migrator: Sql, tenantIds: string[]): Promise<void> {
  if (tenantIds.length === 0) {
    return;
  }
  await migrator.begin(async (tx) => {
    await tx`select set_config('app.current_tenant_id', '00000000-0000-0000-0000-000000000000', true)`;
    await tx`select set_config('app.current_merchant_id', '', true)`;
    await tx`select set_config('app.current_account_manager_id', '', true)`;
    await tx`delete from tenants where id = any(${migrator.array(tenantIds)}::uuid[])`;
  });
}
