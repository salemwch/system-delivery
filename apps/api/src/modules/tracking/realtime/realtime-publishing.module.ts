import { Module } from "@nestjs/common";

import { RealtimeEventHandler } from "./realtime-event.handler.js";
import { RealtimePublisher } from "./realtime.publisher.js";

/**
 * What the worker needs of the live view: the sending half.
 *
 * Not TrackingModule, which would give a process that serves no sockets and
 * ingests no telemetry a second database pool, a subscriber and a 1 Hz timer.
 */
@Module({
  providers: [RealtimePublisher, RealtimeEventHandler],
  exports: [RealtimePublisher, RealtimeEventHandler],
})
export class RealtimePublishingModule {}
