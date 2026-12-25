import { Controller, Get, HttpStatus, Inject, Res } from "@nestjs/common";
import type { FastifyReply } from "fastify";
import type { Redis } from "ioredis";

import { DatabaseService } from "../../../shared/database/index.js";
import { VALKEY_CLIENT } from "../../../shared/valkey/index.js";
import { Public } from "./request-context.js";

/** Under the load balancer's own 5 s limit, so it gets an answer, not a timeout. */
const PROBE_TIMEOUT_MS = 2_000;

interface HealthResponse {
  readonly status: "ok" | "unavailable";
}

/**
 * What the load balancer and the container runtime ask.
 *
 * `/health` answers while the process can answer at all: a container is
 * restarted on it, and restarting the API does not bring a database back.
 * `/ready` also needs PostgreSQL and Valkey: a machine without them is taken out
 * of rotation. Neither says which one is missing, because anyone can ask.
 */
@Controller()
export class HealthController {
  constructor(
    private readonly database: DatabaseService,
    @Inject(VALKEY_CLIENT) private readonly valkey: Redis,
  ) {}

  @Get("health")
  @Public()
  health(): HealthResponse {
    return { status: "ok" };
  }

  @Get("ready")
  @Public()
  async ready(@Res({ passthrough: true }) reply: FastifyReply): Promise<HealthResponse> {
    const reachable = await Promise.all([
      withinTime(this.database.isHealthy()),
      withinTime(
        this.valkey.ping().then(
          () => true,
          // The client's own error log already records why (ConnectionErrorLog).
          () => false,
        ),
      ),
    ]);
    if (reachable.every(Boolean)) {
      return { status: "ok" };
    }
    void reply.status(HttpStatus.SERVICE_UNAVAILABLE);
    return { status: "unavailable" };
  }
}

/** A dependency that does not answer in time counts as unreachable. */
async function withinTime(probe: Promise<boolean>): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => {
      resolve(false);
    }, PROBE_TIMEOUT_MS);
  });
  try {
    return await Promise.race([probe, late]);
  } finally {
    clearTimeout(timer);
  }
}
