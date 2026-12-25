import { randomUUID } from "node:crypto";
import process from "node:process";

import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";

import { TokenService, permissionsForRoles } from "../src/modules/identity/index.js";
import type { Role } from "../src/modules/identity/index.js";
import { REPLAY_HANDLERS } from "../src/modules/platform/index.js";
import type { ConsumedEvent, EventHandler } from "../src/modules/platform/index.js";
import { ProblemDetailsFilter, createFastifyAdapter } from "../src/shared/http/index.js";
import { testSigningKey } from "./config.stub.js";
import { createTestDatabase, withTenantContext } from "./database.harness.js";
import type { TestDatabase } from "./database.harness.js";
import { createTestStorage } from "./storage.harness.js";
import type { TestStorage } from "./storage.harness.js";
import { createTestValkey } from "./valkey.harness.js";
import type { TestValkey } from "./valkey.harness.js";

/** The services the application connects to in a test. */
export interface TestInfrastructure {
  readonly database: TestDatabase;
  readonly valkey: TestValkey;
  readonly storage: TestStorage;
  /** Closes the services and puts the process environment back. */
  close(): Promise<void>;
}

/**
 * Starts the backing services and points the REAL configuration at them.
 *
 * Every value is set, not only the missing ones: with a local `.env` present the
 * application would otherwise connect to the developer's own database while the
 * test seeds and asserts against another.
 */
export async function startInfrastructure(): Promise<TestInfrastructure> {
  const [database, valkey, storage] = await Promise.all([
    createTestDatabase(),
    createTestValkey(),
    createTestStorage(),
  ]);
  const secret = "test_hermetic_secret_that_passes_the_minimum_length_check";
  const values: Readonly<Record<string, string>> = {
    NODE_ENV: "test",
    LOG_LEVEL: "fatal",
    API_BASE_URL: "http://localhost:3000",
    OSRM_URL: "http://localhost:5000",
    DATABASE_URL: database.appUrl,
    MIGRATION_DATABASE_URL: database.migratorUrl,
    RELAY_DATABASE_URL: database.relayUrl,
    VALKEY_URL: valkey.url,
    S3_ENDPOINT: storage.settings.endpoint,
    S3_REGION: storage.settings.region,
    S3_BUCKET: storage.settings.bucket,
    S3_ACCESS_KEY_ID: storage.settings.accessKeyId,
    S3_SECRET_ACCESS_KEY: storage.settings.secretAccessKey,
    JWT_SIGNING_KEY: testSigningKey(),
    TRACKING_TOKEN_SECRET: `${secret}_tracking`,
    FIELD_ENCRYPTION_KEY: Buffer.from("a".repeat(32)).toString("base64"),
  };
  const before = new Map(Object.keys(values).map((key) => [key, process.env[key]]));
  setEnvironment(new Map(Object.entries(values)));

  return {
    database,
    valkey,
    storage,
    close: async () => {
      await Promise.all([database.close(), valkey.close(), storage.close()]);
      setEnvironment(before);
    },
  };
}

function setEnvironment(values: ReadonlyMap<string, string | undefined>): void {
  for (const [key, value] of values) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
}

/** Who is calling, as the signed token says it. */
export interface TestCaller {
  readonly tenantId: string;
  readonly roles: readonly Role[];
  readonly userId?: string;
  readonly merchantId?: string;
  readonly hubScope?: readonly string[];
}

interface TestResponse<T> {
  readonly status: number;
  readonly body: T;
  readonly headers: Readonly<Record<string, unknown>>;
}

export interface TestApp {
  readonly database: TestDatabase;
  readonly nest: NestFastifyApplication;
  /** One HTTP request through guards, pipes, interceptors, RLS and serialisation. */
  call<T = Record<string, unknown>>(
    caller: TestCaller,
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    url: string,
    payload?: object,
  ): Promise<TestResponse<T>>;
  /**
   * Runs this tenant's outbox events through every registered consumer, in
   * order: what the worker does, without the stream in between. Each event is
   * delivered once per call sequence; returns the types delivered.
   */
  deliverEvents(tenantId: string): Promise<string[]>;
  close(): Promise<void>;
}

/** The real `AppModule`, over HTTP, against real services. */
export async function startTestApp(): Promise<TestApp> {
  const infrastructure = await startInfrastructure();
  const { database } = infrastructure;
  // ⚠️ Imported only now. `ConfigModule.forRoot` reads the environment while the
  // module file loads, so a static import would connect to the database in `.env`.
  const { AppModule } = await import("../src/app.module.js");
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const nest = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter());
  nest.useGlobalFilters(new ProblemDetailsFilter());
  await nest.init();
  await nest.getHttpAdapter().getInstance().ready();

  const tokens = nest.get(TokenService, { strict: false });
  const handlers = nest.get<readonly EventHandler[]>(REPLAY_HANDLERS, { strict: false });
  const delivered = new Set<string>();

  async function tokenFor(caller: TestCaller): Promise<string> {
    const { token } = await tokens.issueAccessToken({
      userId: caller.userId ?? randomUUID(),
      tenantId: caller.tenantId,
      actorType: caller.roles.includes("DRIVER") ? "driver" : "user",
      roles: caller.roles,
      permissions: permissionsForRoles(caller.roles),
      hubScope: caller.hubScope ?? [],
      merchantId: caller.merchantId ?? null,
      sessionId: randomUUID(),
    });
    return token;
  }

  return {
    database,
    nest,
    call: async <T>(
      caller: TestCaller,
      method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
      url: string,
      payload?: object,
    ) => {
      const response = await nest.inject({
        method,
        url,
        headers: { authorization: `Bearer ${await tokenFor(caller)}` },
        ...(payload === undefined ? {} : { payload: { ...payload } }),
      });
      return {
        status: response.statusCode,
        body: parseBody<T>(response.body),
        headers: response.headers,
      };
    },
    deliverEvents: async (tenantId) => {
      const events = await pendingEvents(database, tenantId, delivered);
      for (const event of events) {
        delivered.add(event.eventId);
        for (const handler of handlers) {
          if (handler.handles(event.eventType)) {
            await handler.handle(event);
          }
        }
      }
      return events.map((event) => event.eventType);
    },
    close: async () => {
      await nest.close();
      await infrastructure.close();
    },
  };
}

/** JSON when it is JSON, otherwise the text (a printed document, a CSV). */
function parseBody<T>(body: string): T {
  try {
    return JSON.parse(body) as T;
  } catch (error) {
    if (error instanceof SyntaxError) {
      return body as T;
    }
    throw error;
  }
}

async function pendingEvents(
  database: TestDatabase,
  tenantId: string,
  delivered: ReadonlySet<string>,
): Promise<ConsumedEvent[]> {
  const rows = await withTenantContext(
    database.migrator,
    tenantId,
    (tx) => tx<
      {
        event_id: string;
        event_type: string;
        aggregate_type: string;
        aggregate_id: string;
        occurred_at: Date;
        payload: Record<string, unknown>;
      }[]
    >`select event_id, event_type, aggregate_type, aggregate_id, occurred_at, payload
        from outbox order by seq`,
  );
  return rows
    .filter((row) => !delivered.has(row.event_id))
    .map((row) => ({
      streamId: "0-1",
      seq: null,
      eventId: row.event_id,
      tenantId,
      eventType: row.event_type,
      eventVersion: 1,
      aggregateType: row.aggregate_type,
      aggregateId: row.aggregate_id,
      occurredAt: row.occurred_at,
      correlationId: null,
      causationId: null,
      payload: row.payload,
      deliveryCount: 1,
      traceparent: null,
      tracestate: null,
    }));
}
