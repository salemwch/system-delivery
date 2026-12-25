import { Injectable } from "@nestjs/common";
import { and, desc, eq, isNotNull, isNull, lt, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";

import { AuditService } from "../../platform/index.js";
import { DatabaseService, TenantContext } from "../../../shared/database/index.js";
import type { TenantTransaction } from "../../../shared/database/index.js";
import { NotFoundError } from "../../../shared/errors/index.js";
import { parseWithZod } from "../../../shared/http/index.js";
import { listExceptionsSchema, resolveExceptionSchema } from "../domain/dtos.js";
import { dispatchExceptions } from "../domain/schema.js";

/** The kinds the table's CHECK allows (migration 0055). */
type DispatchExceptionKind =
  /** A driver's phone recorded something the server refused (domain §3.8 rule 6). */
  | "OFFLINE_ITEM_REFUSED"
  /** A driver could not serve a stop (domain §3.10 rule 6). */
  | "STOP_SKIPPED"
  /** Planned on a route, and not with the driver when it left. */
  | "PARCEL_LEFT_BEHIND"
  /** A manifest arrived with parcels missing or unexpected (docs/03 P18). */
  | "MANIFEST_DISCREPANCY"
  /** Proof of delivery captured far from the address (docs/03 P8). */
  | "POD_FAR_FROM_ADDRESS";

interface NewException {
  readonly kind: DispatchExceptionKind;
  /** Names the fact, so a retry or a redelivered event records it once. */
  readonly dedupeKey: string;
  readonly occurredAt: Date;
  readonly shipmentId?: string | null;
  readonly routeId?: string | null;
  readonly manifestId?: string | null;
  readonly driverId?: string | null;
  /** Codes, counts and references. Never a name, a phone or an address. */
  readonly detail?: Readonly<Record<string, unknown>>;
}

export interface ExceptionView {
  readonly id: string;
  readonly kind: string;
  readonly shipmentId: string | null;
  readonly trackingNumber: string | null;
  readonly shipmentStatus: string | null;
  readonly routeId: string | null;
  readonly routeCode: string | null;
  readonly manifestId: string | null;
  readonly manifestCode: string | null;
  readonly driverId: string | null;
  readonly driverName: string | null;
  readonly detail: Record<string, unknown>;
  /** What the dispatcher wrote when skipping the stop. */
  readonly skipReason: string | null;
  readonly occurredAt: Date;
  readonly createdAt: Date;
  readonly resolvedAt: Date | null;
  readonly resolution: string | null;
}

export interface ExceptionPage {
  readonly items: readonly ExceptionView[];
  readonly nextCursor: string | null;
  /** Every open one, whatever page is shown. */
  readonly openCount: number;
}

const DEFAULT_PAGE = 50;

/**
 * What went wrong and needs a person (docs/08 §4.2: "exceptions are always
 * visible"). Each entry is a fact with a reference; closing one says what was
 * done about it and is audited. Nothing here changes a parcel, a route or money:
 * the dispatcher does that where it belongs, then closes the entry.
 */
@Injectable()
export class DispatchExceptionService {
  constructor(
    private readonly database: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  /** Records one, in the caller's transaction. A known fact is left as it is. */
  async record(tx: TenantTransaction, input: NewException): Promise<void> {
    await tx
      .insert(dispatchExceptions)
      .values({
        tenantId: TenantContext.requireTenantId(),
        kind: input.kind,
        dedupeKey: input.dedupeKey,
        occurredAt: input.occurredAt,
        shipmentId: input.shipmentId ?? null,
        routeId: input.routeId ?? null,
        manifestId: input.manifestId ?? null,
        driverId: input.driverId ?? null,
        detail: { ...input.detail },
      })
      .onConflictDoNothing();
  }

  async list(input: unknown): Promise<ExceptionPage> {
    const dto = parseWithZod(listExceptionsSchema, input);
    const limit = dto.limit ?? DEFAULT_PAGE;
    return this.database.withTenant(async (tx) => {
      const rows = await selectViews(
        tx,
        and(
          dto.status === "RESOLVED"
            ? isNotNull(dispatchExceptions.resolvedAt)
            : isNull(dispatchExceptions.resolvedAt),
          dto.cursor === undefined ? undefined : lt(dispatchExceptions.id, dto.cursor),
        ),
        limit + 1,
      );
      const open = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(dispatchExceptions)
        .where(isNull(dispatchExceptions.resolvedAt));
      const items = rows.slice(0, limit);
      return {
        items,
        nextCursor: rows.length > limit ? (items.at(-1)?.id ?? null) : null,
        openCount: open[0]?.count ?? 0,
      };
    });
  }

  /** Closes one. Closing it again changes nothing: the first explanation stands. */
  async resolve(id: string, input: unknown, actorUserId: string): Promise<ExceptionView> {
    const dto = parseWithZod(resolveExceptionSchema, input);
    return this.database.withTenant(async (tx) => {
      const closed = await tx
        .update(dispatchExceptions)
        .set({
          resolvedAt: sql`now()`,
          resolvedByUserId: actorUserId,
          resolution: dto.resolution,
        })
        .where(and(eq(dispatchExceptions.id, id), isNull(dispatchExceptions.resolvedAt)))
        .returning({ kind: dispatchExceptions.kind });
      const view = (await selectViews(tx, eq(dispatchExceptions.id, id), 1))[0];
      if (view === undefined) {
        throw new NotFoundError("Exception");
      }
      if (closed.length > 0) {
        await this.audit.record(tx, {
          action: "dispatch.exception_resolved",
          resourceType: "dispatch_exception",
          resourceId: id,
          context: {
            kind: view.kind,
            shipmentId: view.shipmentId,
            routeId: view.routeId,
            resolution: dto.resolution,
          },
        });
      }
      return view;
    });
  }
}

/** Names are read from the parcel, route and driver, under the reader's access. */
async function selectViews(
  tx: TenantTransaction,
  where: SQL | undefined,
  limit: number,
): Promise<ExceptionView[]> {
  return tx
    .select({
      id: dispatchExceptions.id,
      kind: dispatchExceptions.kind,
      shipmentId: dispatchExceptions.shipmentId,
      trackingNumber: sql<
        string | null
      >`(select s.tracking_number from shipments s where s.id = dispatch_exceptions.shipment_id)`,
      shipmentStatus: sql<
        string | null
      >`(select s.status from shipments s where s.id = dispatch_exceptions.shipment_id)`,
      routeId: dispatchExceptions.routeId,
      routeCode: sql<
        string | null
      >`(select r.code from routes r where r.id = dispatch_exceptions.route_id)`,
      manifestId: dispatchExceptions.manifestId,
      manifestCode: sql<
        string | null
      >`(select m.code from manifests m where m.id = dispatch_exceptions.manifest_id)`,
      driverId: dispatchExceptions.driverId,
      driverName: sql<
        string | null
      >`(select d.full_name from drivers d where d.id = dispatch_exceptions.driver_id)`,
      detail: dispatchExceptions.detail,
      skipReason: sql<string | null>`(select rs.failure_reason from route_stops rs
          where rs.id::text = dispatch_exceptions.detail ->> 'routeStopId')`,
      occurredAt: dispatchExceptions.occurredAt,
      createdAt: dispatchExceptions.createdAt,
      resolvedAt: dispatchExceptions.resolvedAt,
      resolution: dispatchExceptions.resolution,
    })
    .from(dispatchExceptions)
    .where(where)
    .orderBy(desc(dispatchExceptions.id))
    .limit(limit);
}
