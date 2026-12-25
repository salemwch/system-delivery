import { Inject, Module } from "@nestjs/common";
import type { OnApplicationShutdown } from "@nestjs/common";
import { Redis } from "ioredis";
import { PinoLogger } from "nestjs-pino";
import postgres from "postgres";
import type { Sql } from "postgres";

import { AppConfigService } from "../../shared/config/index.js";
import { NO_TENANT_YET } from "../../shared/database/index.js";
import { ConnectionErrorLog } from "../../shared/valkey/index.js";
import { FleetModule } from "../fleet/index.js";
import { IdentityModule } from "../identity/index.js";
import { NetworkModule } from "../network/index.js";
import { PlatformModule } from "../platform/index.js";
import { DriverPositionController, TelemetryController } from "./api/telemetry.controller.js";
import { RealtimePublishingModule } from "./realtime/realtime-publishing.module.js";
import { RealtimeGateway, SUBSCRIBER_OPTIONS } from "./realtime/realtime.gateway.js";
import { GeofenceMonitor } from "./telemetry/geofence-monitor.js";
import { PresenceService } from "./telemetry/presence.service.js";
import { TelemetryService } from "./telemetry/telemetry.service.js";
import { TelemetryWriter } from "./telemetry/telemetry-writer.js";
import { REALTIME_SUBSCRIBER, TELEMETRY_POSTGRES_CLIENT } from "./tracking.tokens.js";

/**
 * Tracking context (docs/04-context-map.md §3.9) — Layer 3.
 *
 * Everything real-time and location: GPS ingest, driver presence, and (in the
 * realtime half) WebSocket fan-out.
 *
 * ⚠️ **This module bridges the telemetry plane and the business plane, and that
 * boundary is its entire reason for existing.** It writes ~40/sec at MVP to
 * ~10,000/sec at Tier 3 through a dedicated connection pool, and emits **only**
 * geofence transitions to the business event bus.
 *
 * ADR-005 keeps it inside `core-api` rather than a Go service at MVP scale, and
 * §3.9 notes it is the module extracted first. Its interface is deliberately
 * narrow so that extraction is reimplementing one endpoint, not untangling
 * business logic — which is why it depends only on platform, fleet, and network.
 */
@Module({
  imports: [PlatformModule, IdentityModule, FleetModule, NetworkModule, RealtimePublishingModule],
  controllers: [TelemetryController, DriverPositionController],
  providers: [
    {
      // The dedicated telemetry pool (ADR-005 requirement 4). Small by design:
      // batched writes need few connections, and capping it is what stops a GPS
      // burst from starving the transactional API.
      provide: TELEMETRY_POSTGRES_CLIENT,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService): Sql =>
        postgres(config.get("TELEMETRY_DATABASE_URL") ?? config.get("DATABASE_URL"), {
          max: config.get("TELEMETRY_POOL_MAX"),
          prepare: false,
          onnotice: () => undefined,
          connection: {
            application_name: `${config.get("OTEL_SERVICE_NAME")}-telemetry`,
            statement_timeout: config.get("DATABASE_STATEMENT_TIMEOUT_MS"),
            ...NO_TENANT_YET,
          },
        }),
    },
    {
      // Realtime fan-out needs its own Valkey connection: a client in subscriber
      // mode may issue nothing but subscribe/unsubscribe, so it cannot be the
      // shared client that presence and dedup run GET/SET through.
      provide: REALTIME_SUBSCRIBER,
      inject: [AppConfigService, PinoLogger],
      useFactory: (config: AppConfigService, logger: PinoLogger): Redis => {
        const client = new Redis(config.get("VALKEY_URL"), SUBSCRIBER_OPTIONS);
        // ⚠️ Throttled like the shared client, and named DIFFERENTLY on purpose.
        // Both connect to the same Valkey, so an outage fires both handlers at
        // once; identical `component` values would make one outage read as two.
        const connectionLog = new ConnectionErrorLog(logger, "realtime-subscriber");
        client.on("error", (error: Error) => {
          connectionLog.record(error);
        });
        client.on("ready", () => {
          connectionLog.recovered();
        });
        return client;
      },
    },
    TelemetryWriter,
    PresenceService,
    GeofenceMonitor,
    RealtimeGateway,
    TelemetryService,
  ],
  exports: [TelemetryService, PresenceService, RealtimeGateway, RealtimePublishingModule],
})
export class TrackingModule implements OnApplicationShutdown {
  constructor(
    @Inject(TELEMETRY_POSTGRES_CLIENT) private readonly telemetryClient: Sql,
    @Inject(REALTIME_SUBSCRIBER) private readonly subscriber: Redis,
    private readonly writer: TelemetryWriter,
  ) {}

  /**
   * Drains the buffer before closing the pool.
   *
   * Order matters: flushing after the connections are gone would lose the last
   * second of every driver's trail on every deploy.
   */
  async onApplicationShutdown(): Promise<void> {
    await this.writer.flush();
    await this.telemetryClient.end({ timeout: 5 });
    await this.subscriber.quit();
  }
}
