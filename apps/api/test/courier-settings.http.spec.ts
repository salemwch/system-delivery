import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { startTestApp } from "./app.harness.js";
import type { TestApp } from "./app.harness.js";
import {
  createTenant,
  deleteTenants,
  seedStaffUser,
  withTenantContext,
} from "./database.harness.js";

/**
 * What a courier may change about itself, through HTTP (docs/01 §4.1 #1.8).
 *
 * The point of each test is the effect, not the row: a setting that saves and
 * changes nothing on a driver's phone is the defect these screens had.
 */
describe("courier settings", () => {
  let app: TestApp;
  let tenantId: string;
  let owner: { tenantId: string; roles: ["OWNER"]; userId: string };

  beforeAll(async () => {
    app = await startTestApp();
    tenantId = await createTenant(app.database.migrator, "settings");
    owner = {
      tenantId,
      roles: ["OWNER"],
      userId: await seedStaffUser(app.database.migrator, tenantId),
    };
  }, 240_000);

  afterAll(async () => {
    await deleteTenants(app.database.migrator, [tenantId]);
    await app.close();
  });

  it("renames the company, and only its own", async () => {
    const other = await createTenant(app.database.migrator, "settings-other");
    const saved = await app.call(owner, "PUT", "/v1/tenant/profile", {
      name: "Rapide Express",
      supportedLocales: ["ar", "fr"],
      defaultLocale: "ar",
    });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ name: "Rapide Express", defaultLocale: "ar" });

    const names = await app.database.migrator<{ name: string }[]>`
      select name from tenants where name = 'Rapide Express'`;
    expect(names).toHaveLength(1);
    await deleteTenants(app.database.migrator, [other]);
  });

  it("puts a new reason in the driver's list, and takes a retired one out", async () => {
    const reason = {
      labels: { fr: "Immeuble gardé", ar: "عمارة محروسة" },
      allowsReattempt: true,
      fault: "EXTERNAL",
      displayOrder: 5,
      active: true,
    };
    const added = await app.call(
      owner,
      "PUT",
      "/v1/operating-config/failure-reasons/GUARDED_BUILDING",
      reason,
    );
    expect(added.status).toBe(200);

    const driver = { tenantId, roles: ["DRIVER" as const], userId: randomUUID() };
    const codes = async () => {
      const { body } = await app.call(driver, "GET", "/v1/config/bootstrap");
      return (body["failureReasons"] as { code: string }[]).map((r) => r.code);
    };
    expect((await codes())[0]).toBe("GUARDED_BUILDING");

    await app.call(owner, "PUT", "/v1/operating-config/failure-reasons/GUARDED_BUILDING", {
      ...reason,
      active: false,
    });
    expect(await codes()).not.toContain("GUARDED_BUILDING");
  });

  it("moves the weekend, and says which currency has three decimals", async () => {
    const days = [1, 2, 3, 4, 5, 6, 7].map((dayOfWeek) => ({
      dayOfWeek,
      opensAt: "08:30",
      closesAt: "17:30",
      isWorking: dayOfWeek !== 5,
    }));
    const saved = await app.call(owner, "PUT", "/v1/operating-config/working-hours", { days });
    expect(saved.status).toBe(204);

    const { body } = await app.call(owner, "GET", "/v1/config/bootstrap");
    expect(body).toMatchObject({
      weekendDays: [5],
      locales: ["ar", "fr"],
      currency: { code: "TND", exponent: 3 },
    });
  });

  it("keeps the settings consistent and the change on record", async () => {
    expect(
      (await app.call(owner, "POST", "/v1/operating-config/holidays", { day: "2027-04-09" }))
        .status,
    ).toBe(204);
    await app.call(owner, "PUT", "/v1/operating-config/sla-templates/EXPRESS", {
      deliveryHours: 5,
      reattemptDelayHours: 2,
      maxAttempts: 2,
    });

    const { body } = await app.call(owner, "GET", "/v1/operating-config");
    expect(body["holidays"]).toEqual([{ day: "2027-04-09", label: "" }]);
    expect(body["slaTemplates"]).toContainEqual({
      serviceLevel: "EXPRESS",
      deliveryHours: 5,
      reattemptDelayHours: 2,
      maxAttempts: 2,
    });

    expect(
      (await app.call(owner, "DELETE", "/v1/operating-config/holidays/2027-04-09")).status,
    ).toBe(204);
    expect(
      (await app.call(owner, "DELETE", "/v1/operating-config/holidays/2027-04-09")).status,
    ).toBe(404);

    const trail = await withTenantContext(
      app.database.migrator,
      tenantId,
      (tx) => tx<{ resource_type: string }[]>`
        select distinct resource_type from audit_log where action = 'tenant.updated'`,
    );
    expect(trail.map((row) => row.resource_type)).toEqual(
      expect.arrayContaining(["holiday", "sla_template", "working_hours", "failure_reason"]),
    );
  });

  it("is the owner's to change", async () => {
    const dispatcher = { tenantId, roles: ["DISPATCHER" as const], userId: randomUUID() };
    expect((await app.call(dispatcher, "GET", "/v1/operating-config")).status).toBe(403);
  });
});
