import { Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";

import { DatabaseService } from "../../../shared/database/index.js";
import type { TenantId } from "../../../shared/database/index.js";
import type { NightlyResult, NightlyTask } from "../domain/nightly-task.js";

const BATCH = 5_000;

/**
 * Deletes what is past its retention (docs/06-database-design.md §9): published
 * events, message logs, expired sessions and codes. How long each is kept is in
 * `purge_expired_rows` (migration 0057). GPS positions are not here: TimescaleDB
 * drops those itself (migration 0018).
 */
@Injectable()
export class RetentionService implements NightlyTask {
  readonly name = "retention";

  constructor(private readonly database: DatabaseService) {}

  async run(tenantId: TenantId): Promise<NightlyResult> {
    const counts: Record<string, number> = {};
    for (;;) {
      const rows = await this.database.withTenant(
        (tx) =>
          tx.execute<{ source: string; removed: string }>(
            sql`select source, removed from purge_expired_rows(${BATCH}::int)`,
          ),
        tenantId,
      );
      for (const row of rows) {
        counts[row.source] = (counts[row.source] ?? 0) + Number(row.removed);
      }
      // A full batch means there may be more of that kind.
      if (rows.every((row) => Number(row.removed) < BATCH)) {
        return { counts };
      }
    }
  }
}
