import { Injectable } from "@nestjs/common";
import { and, desc, eq, ilike, like, lt, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";

import { AuditService } from "../../platform/index.js";
import {
  DatabaseService,
  TenantContext,
  containsPattern,
  isUniqueViolation,
} from "../../../shared/database/index.js";
import type { TenantTransaction } from "../../../shared/database/index.js";
import { BusinessRuleError, ConflictError, NotFoundError } from "../../../shared/errors/index.js";
import { parseWithZod } from "../../../shared/http/index.js";
import {
  blockRecipientSchema,
  createRecipientSchema,
  updateRecipientSchema,
} from "../domain/dtos.js";
import { recipients } from "../domain/schema.js";
import type { NewRecipient, Recipient } from "../domain/schema.js";

export interface RecipientPage {
  readonly items: Recipient[];
  readonly nextCursor: string | null;
}

export interface ListRecipientsParams {
  readonly limit?: number;
  readonly cursor?: string;
  readonly blocked?: boolean;
  /** Part of a name, or of a phone number as somebody reads it out. */
  readonly q?: string;
}

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 200;

/**
 * Recipients — the reusable address book (docs/02-domain-model.md §3.19).
 *
 * Unique on (tenant, phone): the phone is the identity in MENA. The delivery
 * counters (`totalShipments`, `successfulDeliveries`, …) are counted from that
 * person's parcels when they are read, so they cannot drift from them (rule 3).
 */
@Injectable()
export class RecipientService {
  constructor(
    private readonly database: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  /**
   * The person a new parcel is for: the one the book already knows by this
   * phone, or a new entry. Somebody blocked is refused (§3.19 rule 4).
   */
  async resolve(person: {
    readonly phone: string;
    readonly fullName: string;
    readonly phoneAlt?: string | undefined;
    readonly preferredLanguage?: string | undefined;
  }): Promise<string> {
    const known = await this.findByPhone(person.phone);
    if (known !== null) {
      return acceptable(known).id;
    }
    try {
      return (await this.create(person)).id;
    } catch (error) {
      // Created by somebody else in between: use theirs.
      const again = error instanceof ConflictError ? await this.findByPhone(person.phone) : null;
      if (again === null) {
        throw error;
      }
      return acceptable(again).id;
    }
  }

  /** Refuses a phone number whose owner no longer gets parcels from us. */
  async refuseBlocked(phone: string): Promise<void> {
    const known = await this.findByPhone(phone);
    if (known !== null) {
      acceptable(known);
    }
  }

  async create(input: unknown): Promise<Recipient> {
    const dto = parseWithZod(createRecipientSchema, input);
    try {
      return await this.database.withTenant(async (tx) => {
        const tenantId = TenantContext.requireTenantId();
        const values: NewRecipient = {
          tenantId,
          fullName: dto.fullName,
          phone: dto.phone,
          ...(dto.phoneAlt === undefined ? {} : { phoneAlt: dto.phoneAlt }),
          ...(dto.defaultAddressId === undefined ? {} : { defaultAddressId: dto.defaultAddressId }),
          ...(dto.preferredLanguage === undefined
            ? {}
            : { preferredLanguage: dto.preferredLanguage }),
          ...(dto.notes === undefined ? {} : { notes: dto.notes }),
        };
        const rows = await tx.insert(recipients).values(values).returning();
        return requireRow(rows);
      });
    } catch (error) {
      if (isUniqueViolation(error, "recipients_tenant_phone_uq")) {
        throw new ConflictError(
          "RECIPIENT_PHONE_TAKEN",
          `A recipient with phone ${dto.phone} already exists — edit or merge it instead.`,
        );
      }
      throw error;
    }
  }

  async getById(id: string): Promise<Recipient> {
    return this.database.withTenant(async (tx) => {
      const rows = await tx.select().from(recipients).where(eq(recipients.id, id)).limit(1);
      return withHistory(tx, requireFound(rows[0], "Recipient"));
    });
  }

  /**
   * Looks a recipient up by phone (its natural key), or `null` if none. The
   * shipment module uses this to decide between reusing and creating the book
   * entry for an incoming shipment.
   */
  async findByPhone(phone: string): Promise<Recipient | null> {
    return this.database.withTenant(async (tx) => {
      const rows = await tx.select().from(recipients).where(eq(recipients.phone, phone)).limit(1);
      return rows[0] ?? null;
    });
  }

  async list(params: ListRecipientsParams = {}): Promise<RecipientPage> {
    const limit = clampLimit(params.limit);
    return this.database.withTenant(async (tx) => {
      const conditions = [
        ...(params.blocked === undefined ? [] : [eq(recipients.isBlocked, params.blocked)]),
        ...(params.cursor === undefined ? [] : [lt(recipients.id, params.cursor)]),
        ...(params.q === undefined ? [] : [matching(params.q)]),
      ];
      const rows = await tx
        .select()
        .from(recipients)
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(recipients.id))
        .limit(limit + 1);
      const page = toPage(rows, limit);
      return { ...page, items: await withHistories(tx, page.items) };
    });
  }

  async update(id: string, input: unknown): Promise<Recipient> {
    const dto = parseWithZod(updateRecipientSchema, input);
    return this.database.withTenant(async (tx) => {
      const rows = await tx
        .update(recipients)
        .set({
          ...(dto.fullName === undefined ? {} : { fullName: dto.fullName }),
          ...(dto.phoneAlt === undefined ? {} : { phoneAlt: dto.phoneAlt }),
          ...(dto.defaultAddressId === undefined ? {} : { defaultAddressId: dto.defaultAddressId }),
          ...(dto.preferredLanguage === undefined
            ? {}
            : { preferredLanguage: dto.preferredLanguage }),
          ...(dto.notes === undefined ? {} : { notes: dto.notes }),
          updatedAt: sql`now()`,
        })
        .where(eq(recipients.id, id))
        .returning();
      return withHistory(tx, requireFound(rows[0], "Recipient"));
    });
  }

  /** Blocks new shipments to a repeat refuser (domain §3.19 rule 4). */
  async block(id: string, input: unknown): Promise<Recipient> {
    const dto = parseWithZod(blockRecipientSchema, input);
    return this.setBlocked(id, true, dto.reason);
  }

  async unblock(id: string): Promise<Recipient> {
    return this.setBlocked(id, false, null);
  }

  private async setBlocked(
    id: string,
    isBlocked: boolean,
    blockReason: string | null,
  ): Promise<Recipient> {
    return this.database.withTenant(async (tx) => {
      const rows = await tx
        .update(recipients)
        .set({ isBlocked, blockReason, updatedAt: sql`now()` })
        .where(eq(recipients.id, id))
        .returning();
      const person = requireFound(rows[0], "Recipient");
      await this.audit.record(tx, {
        action: isBlocked ? "recipient.blocked" : "recipient.unblocked",
        resourceType: "recipient",
        resourceId: id,
        context: { reason: blockReason },
      });
      return withHistory(tx, person);
    });
  }
}

function acceptable(person: Recipient): Recipient {
  if (person.isBlocked) {
    throw new BusinessRuleError(
      "RECIPIENT_BLOCKED",
      "This recipient is blocked; no new parcel is accepted for them.",
    );
  }
  return person;
}

/** A phone is read out in pairs and without its country code, hence the digits. */
function matching(q: string): SQL | undefined {
  const digits = q.replace(/\D/gu, "");
  return or(
    ilike(recipients.fullName, containsPattern(q)),
    ...(digits.length < 4 ? [] : [like(recipients.phone, containsPattern(digits))]),
  );
}

async function withHistory(tx: TenantTransaction, person: Recipient): Promise<Recipient> {
  return requireRow(await withHistories(tx, [person]));
}

/**
 * Counted from the parcels, in one query for a whole page. Raw SQL because
 * shipments belong to a layer above this one; RLS narrows them as usual.
 */
async function withHistories(
  tx: TenantTransaction,
  people: readonly Recipient[],
): Promise<Recipient[]> {
  if (people.length === 0) {
    return [];
  }
  const ids = sql.join(
    people.map((person) => sql`${person.id}::uuid`),
    sql`, `,
  );
  const rows = await tx.execute<{
    recipient_id: string;
    total: number;
    delivered: number;
    attempts: number;
    last_at: string;
  }>(sql`
    select recipient_id,
           count(*)::int as total,
           (count(*) filter (where status = 'DELIVERED'))::int as delivered,
           coalesce(sum(attempt_count), 0)::int as attempts,
           max(created_at)::text as last_at
      from shipments
     where recipient_id in (${ids})
     group by recipient_id`);
  const byId = new Map(rows.map((row) => [row.recipient_id, row]));
  return people.map((person) => {
    const row = byId.get(person.id);
    return {
      ...person,
      totalShipments: row?.total ?? 0,
      successfulDeliveries: row?.delivered ?? 0,
      // Every delivery took one attempt; the rest of them failed.
      failedDeliveries: row === undefined ? 0 : row.attempts - row.delivered,
      lastShipmentAt: row === undefined ? null : new Date(row.last_at),
    };
  });
}

function clampLimit(limit: number | undefined): number {
  if (limit === undefined) {
    return DEFAULT_PAGE_SIZE;
  }
  return Math.max(1, Math.min(MAX_PAGE_SIZE, Math.trunc(limit)));
}

function toPage(rows: Recipient[], limit: number): RecipientPage {
  if (rows.length > limit) {
    const items = rows.slice(0, limit);
    return { items, nextCursor: items[items.length - 1]?.id ?? null };
  }
  return { items: rows, nextCursor: null };
}

function requireRow(rows: Recipient[]): Recipient {
  const row = rows[0];
  if (row === undefined) {
    throw new Error("Recipient insert returned no row");
  }
  return row;
}

function requireFound(row: Recipient | undefined, resource: string): Recipient {
  if (row === undefined) {
    throw new NotFoundError(resource);
  }
  return row;
}
