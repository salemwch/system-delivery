import { Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";

import { DatabaseService } from "../../../shared/database/index.js";
import type { TenantId } from "../../../shared/database/index.js";
import { alertFor } from "../../platform/index.js";
import type { NightlyResult, NightlyTask } from "../../platform/index.js";
import { statusAfter } from "../domain/shipment-status.js";

const PAGE = 1_000;

/**
 * Checks every night that a parcel's status is what its events say (invariant
 * I10, docs/02-domain-model.md §4). `applyTo` writes both in one transaction, so
 * a difference means something else wrote the row.
 *
 * Only parcels changed in the last two days: an older one was checked then, and
 * has not moved since.
 */
@Injectable()
export class ProjectionCheckService implements NightlyTask {
  readonly name = "parcel-status";

  constructor(private readonly database: DatabaseService) {}

  async run(tenantId: TenantId): Promise<NightlyResult> {
    const broken: Record<string, string | null>[] = [];
    let checked = 0;
    let after = "00000000-0000-0000-0000-000000000000";
    for (;;) {
      const rows = await this.database.withTenant(
        (tx) =>
          tx.execute<{
            id: string;
            status: string;
            last_sequence: string;
            events: string[];
            event_sequence: string | null;
          }>(sql`
            select s.id, s.status, s.last_sequence::text, e.events, e.event_sequence::text
              from shipments s
              cross join lateral (
                select coalesce(array_agg(v.event_type order by v.sequence), '{}') as events,
                       max(v.sequence) as event_sequence
                  from shipment_events v
                 where v.shipment_id = s.id) e
             where s.tenant_id = ${tenantId} and s.id > ${after}
               and s.updated_at >= now() - interval '2 days'
             order by s.id
             limit ${PAGE}`),
        tenantId,
      );
      for (const row of rows) {
        const expected = statusAfter(row.events);
        if (row.status !== expected || row.last_sequence !== row.event_sequence) {
          broken.push({
            shipmentId: row.id,
            status: row.status,
            expected,
            lastSequence: row.last_sequence,
            eventSequence: row.event_sequence,
          });
        }
      }
      checked += rows.length;
      const last = rows.at(-1);
      if (last === undefined || rows.length < PAGE) {
        return { alerts: alertFor("shipment.status_drift", broken), counts: { checked } };
      }
      after = last.id;
    }
  }
}
