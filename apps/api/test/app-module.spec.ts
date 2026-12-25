import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TestingModule } from "@nestjs/testing";

import { startInfrastructure } from "./app.harness.js";
import type { TestInfrastructure } from "./app.harness.js";

/**
 * The application's dependency graph actually resolves.
 *
 * `compile()` resolves and INSTANTIATES every provider and controller in the
 * graph, so a missing import, an unexported provider or a circular dependency
 * fails here rather than in production. `init()` is deliberately NOT called —
 * that would start listeners and background work, and this suite is about the
 * graph, not the runtime.
 *
 * HERMETIC: `startInfrastructure` sets every required environment variable, so it
 * passes identically with or without a .env file.
 */

describe("composition roots", () => {
  let infrastructure: TestInfrastructure;
  const opened: TestingModule[] = [];

  beforeAll(async () => {
    infrastructure = await startInfrastructure();
  });

  afterAll(async () => {
    await Promise.all(opened.map(async (ref) => ref.close()));
    await infrastructure.close();
  });

  /**
   * Both roots because they are DIFFERENT GRAPHS. The worker binds the stream
   * consumer and the relay the API deliberately does not run, so a provider can
   * resolve in one and not the other.
   */
  const roots = [
    // Imported when the test runs: configuration is read as the file loads.
    {
      name: "AppModule (core-api)",
      load: async () => (await import("../src/app.module.js")).AppModule,
    },
    {
      name: "WorkerModule (core-worker)",
      load: async () => (await import("../src/worker.module.js")).WorkerModule,
    },
  ] as const;

  for (const root of roots) {
    it(`resolves every provider in ${root.name}`, async () => {
      const moduleRef = await Test.createTestingModule({ imports: [await root.load()] }).compile();
      opened.push(moduleRef);

      expect(moduleRef).toBeDefined();
    }, 120_000);
  }
});
