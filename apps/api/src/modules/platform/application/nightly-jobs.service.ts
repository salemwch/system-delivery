import { Inject, Injectable } from "@nestjs/common";
import type { OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { Queue, Worker } from "bullmq";
import type { Job } from "bullmq";
import { sql } from "drizzle-orm";
import type { Redis } from "ioredis";

import { DatabaseService, asTenantId } from "../../../shared/database/index.js";
import type { TenantId } from "../../../shared/database/index.js";
import { NIGHTLY_CONNECTION, NIGHTLY_LOGGER, NIGHTLY_TASKS } from "../domain/nightly-task.js";
import type { NightlyTask } from "../domain/nightly-task.js";
import type { ConsumerLogger } from "./event-stream-consumer.js";

const QUEUE = "nightly";
/** 02:30 UTC: the night in Tunisia, after the last handover of the day. */
const WHEN = { pattern: "30 2 * * *", tz: "UTC" } as const;
const JOB_OPTIONS = {
  attempts: 4,
  backoff: { type: "exponential", delay: 60_000 },
  removeOnComplete: 30,
  removeOnFail: 30,
} as const;

/**
 * Runs every {@link NightlyTask} for every tenant, once a night
 * (docs/01-mvp-scope.md §2: "retention jobs, scheduled reconciliation").
 *
 * BullMQ keeps the schedule in Valkey, so of all the workers running exactly one
 * does each night's work, and a night missed while the worker was down is done
 * when it comes back.
 *
 * A broken rule is an ERROR line named `nightly.alert`; a task that could not run
 * after its retries is one named `nightly.failed`. The log alerts watch both.
 */
@Injectable()
export class NightlyJobs implements OnApplicationBootstrap, OnModuleDestroy {
  private queue: Queue | undefined;
  private worker: Worker | undefined;

  constructor(
    private readonly database: DatabaseService,
    @Inject(NIGHTLY_CONNECTION) private readonly connection: Redis,
    @Inject(NIGHTLY_TASKS) private readonly tasks: readonly NightlyTask[],
    @Inject(NIGHTLY_LOGGER) private readonly logger: ConsumerLogger,
  ) {}

  onApplicationBootstrap(): void {
    // Not awaited: with Valkey down it would hold up the event consumers, which
    // start in the same phase. The connection keeps the commands until it is back.
    this.start().catch((error: unknown) => {
      this.logger.error({ err: error }, "nightly.failed: the schedule could not be set");
    });
  }

  async start(): Promise<void> {
    const queue = new Queue(QUEUE, { connection: this.connection });
    const worker = new Worker(QUEUE, (job) => this.process(job), { connection: this.connection });
    this.queue = queue;
    this.worker = worker;
    const onError = (error: Error): void => {
      this.logger.warn({ err: error }, "nightly jobs: queue error");
    };
    queue.on("error", onError);
    worker.on("error", onError);
    worker.on("failed", (job, error) => {
      if (job === undefined || job.attemptsMade >= (job.opts.attempts ?? 1)) {
        this.logger.error({ task: job?.name, err: error }, "nightly.failed: a task did not run");
      }
    });

    for (const task of this.tasks) {
      await queue.upsertJobScheduler(task.name, WHEN, { name: task.name, opts: JOB_OPTIONS });
    }
    // A task taken out of the code would otherwise fail every night from then on.
    const known = new Set(this.tasks.map((task) => task.name));
    for (const scheduler of await queue.getJobSchedulers()) {
      if (!known.has(scheduler.key)) {
        await queue.removeJobScheduler(scheduler.key);
      }
    }
  }

  async onModuleDestroy(): Promise<void> {
    // The worker first: it waits for the task it is running.
    await this.worker?.close();
    await this.queue?.close();
  }

  private async process(job: Job): Promise<void> {
    const task = this.tasks.find((candidate) => candidate.name === job.name);
    if (task === undefined) {
      throw new Error(`No nightly task is called "${job.name}"`);
    }
    await this.runTask(task);
  }

  /** One task for every tenant. One tenant's failure does not cost the others theirs. */
  async runTask(task: NightlyTask): Promise<void> {
    const startedAt = Date.now();
    const failures: Error[] = [];
    const totals: Record<string, number> = {};
    const tenantIds = await this.tenants();

    for (const tenantId of tenantIds) {
      try {
        const { alerts = [], counts = {} } = await task.run(tenantId);
        for (const alert of alerts) {
          this.logger.error(
            { task: task.name, tenantId, ...alert },
            `nightly.alert: ${alert.rule}`,
          );
        }
        for (const [name, count] of Object.entries(counts)) {
          totals[name] = (totals[name] ?? 0) + count;
        }
      } catch (error) {
        this.logger.warn(
          { task: task.name, tenantId, err: error },
          "nightly task failed for a tenant",
        );
        failures.push(error instanceof Error ? error : new Error(String(error)));
      }
    }

    if (failures.length > 0) {
      throw new AggregateError(
        failures,
        `${task.name}: ${failures.length} of ${tenantIds.length} tenants failed`,
      );
    }
    this.logger.info(
      { task: task.name, tenants: tenantIds.length, totals, durationMs: Date.now() - startedAt },
      "nightly task done",
    );
  }

  private async tenants(): Promise<readonly TenantId[]> {
    const rows = await this.database.withoutTenantScope((tx) =>
      tx.execute<{ id: string }>(sql`select tenant_ids_for_jobs() as id`),
    );
    return rows.map((row) => asTenantId(row.id));
  }
}
