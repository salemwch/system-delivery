import { Inject, Injectable } from "@nestjs/common";
import { Redis } from "ioredis";
import { PinoLogger } from "nestjs-pino";

import { VALKEY_CLIENT } from "../../../shared/valkey/index.js";
import type { ServerMessage } from "./protocol.js";
import type { DriverPositionUpdate } from "./realtime-connection.js";

/** Valkey channel carrying one tenant's live positions across API instances. */
export function positionChannel(tenantId: string): string {
  return `rt:${tenantId}:positions`;
}

export function eventChannel(tenantId: string): string {
  return `rt:${tenantId}:events`;
}

/**
 * The sending half of the live view: whatever process learns something tells
 * every API instance holding a dispatcher's socket.
 *
 * Apart from the gateway because the worker sends too, and it holds no sockets.
 *
 * Fire-and-forget. The live view is a convenience over the database: a Valkey
 * hiccup must never fail a driver's upload or stall a consumer.
 */
@Injectable()
export class RealtimePublisher {
  constructor(
    @Inject(VALKEY_CLIENT) private readonly valkey: Redis,
    private readonly logger: PinoLogger,
  ) {}

  /** A driver's new position, from telemetry ingest. */
  publishPosition(tenantId: string, update: DriverPositionUpdate): void {
    this.send(positionChannel(tenantId), tenantId, update);
  }

  /** A fact for the tenant's dispatchers: a parcel changed, or an alert. */
  publishEvent(tenantId: string, message: ServerMessage): void {
    this.send(eventChannel(tenantId), tenantId, message);
  }

  private send(channel: string, tenantId: string, message: unknown): void {
    void this.valkey.publish(channel, JSON.stringify(message)).catch((error: unknown) => {
      this.logger.warn(
        { err: error instanceof Error ? error : new Error(String(error)), tenantId, channel },
        "failed to publish to the live view",
      );
    });
  }
}
