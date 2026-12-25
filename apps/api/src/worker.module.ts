import { Inject, Module } from "@nestjs/common";
import type { OnApplicationShutdown, Provider, Type } from "@nestjs/common";
import { drizzle } from "drizzle-orm/postgres-js";
import { Redis } from "ioredis";
import { LoggerModule, PinoLogger } from "nestjs-pino";
import postgres from "postgres";
import type { Sql } from "postgres";

import { DispatchEventHandler, DispatchModule } from "./modules/dispatch/index.js";
import { BooksCheckService, FinanceModule, LedgerEventHandler } from "./modules/finance/index.js";
import { NotificationEventHandler, NotificationModule } from "./modules/notification/index.js";
import {
  EVENT_PUBLISHER,
  EventStreamConsumer,
  NIGHTLY_CONNECTION,
  NIGHTLY_LOGGER,
  NIGHTLY_TASKS,
  NightlyJobs,
  OutboxRelayService,
  PlatformModule,
  RELAY_DATABASE,
  RELAY_LOGGER,
  RetentionService,
  ValkeyStreamEventPublisher,
} from "./modules/platform/index.js";
import type {
  ConsumerLogger,
  EventHandler,
  NightlyTask,
  RelayLogger,
} from "./modules/platform/index.js";
import {
  CodStatusEventHandler,
  PickupScanEventHandler,
  ProjectionCheckService,
  ShipmentModule,
} from "./modules/shipment/index.js";
import { RealtimeEventHandler, RealtimePublishingModule } from "./modules/tracking/index.js";
import { AppConfigModule } from "./shared/config/config.module.js";
import { AppConfigService } from "./shared/config/index.js";
import { CryptoModule } from "./shared/crypto/crypto.module.js";
import { DatabaseModule } from "./shared/database/database.module.js";
import { MoneyModule } from "./shared/money/money.module.js";
import { StorageModule } from "./shared/storage/storage.module.js";
import { DatabaseService } from "./shared/database/database.service.js";
import type { Database } from "./shared/database/index.js";
import { ValkeyModule } from "./shared/valkey/valkey.module.js";

/**
 * The `dp_relay` connection (docs/03-event-storming.md §2.3).
 *
 * A dedicated, low-concurrency pool: the relay is one loop, not a request fleet.
 * `prepare: false` keeps it PgBouncer-compatible like the app pool.
 */
const RELAY_POSTGRES_CLIENT = Symbol("RELAY_POSTGRES_CLIENT");

/**
 * Each stream consumer gets its OWN Valkey connection.
 *
 * An `XREADGROUP ... BLOCK` holds its connection for the whole wait, so sharing
 * one connection across the relay and every consumer would serialise them all
 * behind a single 5-second block. These connections also deliberately carry NO
 * tight `commandTimeout` — unlike the shared `VALKEY_CLIENT`, whose timeout exists
 * to stop the relay pinning Postgres row locks — because a blocking read is
 * SUPPOSED to wait up to `EVENT_CONSUMER_BLOCK_MS`; a 5s command timeout on a 5s
 * block would abort every idle poll. `maxRetriesPerRequest: null` is ioredis's
 * blocking-safe setting.
 */
const STREAM_CLIENTS = Symbol("STREAM_CLIENTS");

/** A Valkey connection tuned for blocking stream reads (see the symbols above). */
function makeStreamClient(config: AppConfigService, logger: PinoLogger, component: string): Redis {
  const client = new Redis(config.get("VALKEY_URL"), { maxRetriesPerRequest: null });
  // An ioredis client is an EventEmitter; an unhandled 'error' would crash the
  // process. Surface transport/reconnect errors as structured logs.
  client.on("error", (error: Error) => {
    logger.error({ err: error, component }, "Valkey stream client error");
  });
  return client;
}

/** Adapts the app's Pino logger to a consumer/relay's narrow logger port. */
function taggedLogger(logger: PinoLogger, component: string): ConsumerLogger {
  return {
    info: (obj, msg) => {
      logger.info({ ...obj, component }, msg);
    },
    warn: (obj, msg) => {
      logger.warn({ ...obj, component }, msg);
    },
    error: (obj, msg) => {
      logger.error({ ...obj, component }, msg);
    },
  };
}

/** The wiring of one consumer group: its own connection and its own read loop. */
function streamConsumer(
  name: string,
  handler: Type<EventHandler>,
): { readonly client: symbol; readonly providers: Provider[] } {
  const client = Symbol(`${name}-stream-client`);
  return {
    client,
    providers: [
      {
        provide: client,
        inject: [AppConfigService, PinoLogger],
        useFactory: (config: AppConfigService, logger: PinoLogger): Redis =>
          makeStreamClient(config, logger, `${name}-consumer`),
      },
      {
        provide: Symbol(`${name}-consumer`),
        inject: [client, DatabaseService, handler, AppConfigService, PinoLogger],
        useFactory: (
          valkey: Redis,
          database: DatabaseService,
          eventHandler: EventHandler,
          config: AppConfigService,
          logger: PinoLogger,
        ): EventStreamConsumer =>
          new EventStreamConsumer(
            valkey,
            database,
            eventHandler,
            taggedLogger(logger, `event-consumer:${name}`),
            config,
          ),
      },
    ],
  };
}

/**
 * Every consumer group this process runs. Adding one here is not enough on its
 * own: add its handler to `REPLAY_HANDLERS` in app.module.ts too, or a dead
 * letter of its events cannot be replayed.
 */
const CONSUMERS = [
  // Shipment events → recipient SMS.
  streamConsumer("notification", NotificationEventHandler),
  // cod.collected → double-entry postings.
  streamConsumer("ledger", LedgerEventHandler),
  // A scanned parcel → driver custody on the shipment.
  streamConsumer("pickup-scan", PickupScanEventHandler),
  // Cash counted, paid out or given back → the parcel's COD status.
  streamConsumer("cod-status", CodStatusEventHandler),
  // What happened to a parcel → the stop it was on, and the dispatcher's queue.
  streamConsumer("dispatch", DispatchEventHandler),
  // Anything a parcel did → the dispatchers watching the board.
  streamConsumer("realtime", RealtimeEventHandler),
];

/**
 * The core-worker composition root (docs/01-mvp-scope.md §2 — same image,
 * queue-consumer entrypoint).
 *
 * Runs the background plane: the outbox relay (dp_relay) drains Postgres → Valkey,
 * and one {@link EventStreamConsumer} per consumer group drains Valkey → handlers.
 * Consumers write tenant-scoped tables as dp_app (via the global DatabaseModule),
 * setting tenant context per event, so RLS holds on the async path too.
 *
 * Each entry of {@link CONSUMERS} is an independent group with its own Valkey
 * position and its own connection, so a slow or failing consumer never blocks the
 * others — or the relay.
 */
@Module({
  imports: [
    AppConfigModule,
    DatabaseModule,
    MoneyModule,
    // DispatchModule reads drivers through FleetModule, whose DriverService
    // decrypts their personal data.
    CryptoModule,
    // ShipmentModule builds PodMediaService, which needs OBJECT_STORAGE: this
    // root boots without it otherwise, though no consumer uploads anything.
    StorageModule,
    ValkeyModule,
    PlatformModule,
    NotificationModule,
    FinanceModule,
    ShipmentModule,
    DispatchModule,
    RealtimePublishingModule,
    LoggerModule.forRootAsync({
      imports: [AppConfigModule],
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => ({
        pinoHttp: {
          level: config.get("LOG_LEVEL"),
          ...(config.isProduction
            ? {}
            : {
                transport: {
                  target: "pino-pretty",
                  options: { singleLine: true, translateTime: "HH:MM:ss.l" },
                },
              }),
          customProps: () => ({ service: "core-worker" }),
        },
      }),
    }),
  ],
  providers: [
    {
      provide: RELAY_POSTGRES_CLIENT,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService): Sql =>
        postgres(config.get("RELAY_DATABASE_URL"), {
          max: 4,
          prepare: false,
          onnotice: () => undefined,
          connection: {
            application_name: "core-worker-relay",
            statement_timeout: config.get("DATABASE_STATEMENT_TIMEOUT_MS"),
          },
        }),
    },
    {
      provide: RELAY_DATABASE,
      inject: [RELAY_POSTGRES_CLIENT],
      useFactory: (client: Sql): Database => drizzle(client),
    },
    {
      provide: EVENT_PUBLISHER,
      useClass: ValkeyStreamEventPublisher,
    },
    {
      provide: RELAY_LOGGER,
      inject: [PinoLogger],
      useFactory: (logger: PinoLogger): RelayLogger => taggedLogger(logger, "outbox-relay"),
    },
    OutboxRelayService,

    ...CONSUMERS.flatMap((consumer) => consumer.providers),
    {
      provide: STREAM_CLIENTS,
      inject: [...CONSUMERS.map((consumer) => consumer.client), NIGHTLY_CONNECTION],
      useFactory: (...clients: Redis[]): readonly Redis[] => clients,
    },

    {
      provide: NIGHTLY_CONNECTION,
      inject: [AppConfigService, PinoLogger],
      useFactory: (config: AppConfigService, logger: PinoLogger): Redis =>
        makeStreamClient(config, logger, "nightly-jobs"),
    },
    {
      provide: NIGHTLY_LOGGER,
      inject: [PinoLogger],
      useFactory: (logger: PinoLogger): ConsumerLogger => taggedLogger(logger, "nightly-jobs"),
    },
    {
      provide: NIGHTLY_TASKS,
      inject: [RetentionService, BooksCheckService, ProjectionCheckService],
      useFactory: (...tasks: NightlyTask[]): readonly NightlyTask[] => tasks,
    },
    NightlyJobs,
  ],
})
export class WorkerModule implements OnApplicationShutdown {
  constructor(
    @Inject(RELAY_POSTGRES_CLIENT) private readonly relayClient: Sql,
    @Inject(STREAM_CLIENTS) private readonly streams: readonly Redis[],
  ) {}

  async onApplicationShutdown(): Promise<void> {
    // Consumers have already stopped their loops (onModuleDestroy) by now, so the
    // connections are idle. Close the relay pool and every consumer connection.
    await this.relayClient.end({ timeout: 5 });
    await Promise.all(this.streams.map((stream) => stream.quit()));
  }
}
