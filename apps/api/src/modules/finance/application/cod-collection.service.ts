import { Injectable } from "@nestjs/common";
import { and, eq, isNull, sql } from "drizzle-orm";

import { TenantContext, generateUuidV7 } from "../../../shared/database/index.js";
import type { TenantTransaction } from "../../../shared/database/index.js";
import { BusinessRuleError, ConflictError } from "../../../shared/errors/index.js";
import { driverCash, hubCash, merchantPayable } from "../domain/accounts.js";
import type { AccountRef } from "../domain/ledger.js";
import { codCollections, codRemittances } from "../domain/schema.js";
import type { CodCollection } from "../domain/schema.js";
import { LedgerService } from "./ledger.service.js";

export interface RecordCollectionInput {
  readonly tenantId: string;
  readonly shipmentId: string;
  readonly driverId: string;
  /** Null when the parcel has no merchant: the cash accrues to the courier. */
  readonly merchantId: string | null;
  readonly amountMinor: bigint;
  readonly currency: string;
  readonly collectedAt: Date;
  /** The `cod.collected` event, when that is what reported it. */
  readonly sourceEventId?: string;
}

/**
 * COD collections: which parcels the cash belongs to, from the doorstep to the
 * merchant (migration 0054).
 *
 * ⚠️ Every method runs inside the CALLER's transaction. A collection row and the
 * ledger posting it describes commit together or not at all.
 */
@Injectable()
export class CodCollectionService {
  constructor(private readonly ledger: LedgerService) {}

  /**
   * Records one collection: DEBIT driver_cash, CREDIT merchant_payable (domain
   * §3.15), and its row. Returns false when this parcel was already recorded.
   *
   * The unique (tenant, parcel) key is what makes it idempotent: a redelivered
   * event, or the consumer and a handover reaching the same parcel together, post
   * the money once.
   */
  async record(tx: TenantTransaction, input: RecordCollectionInput): Promise<boolean> {
    // The driver's account before the row: see LedgerService.lockBalance. The
    // other way round, this and a handover recording the same parcel deadlock.
    await this.ledger.lockBalance(tx, input.tenantId, input.currency, driverCash(input.driverId));
    const transactionId = await generateUuidV7(tx);
    const claimed = await tx
      .insert(codCollections)
      .values({
        tenantId: input.tenantId,
        shipmentId: input.shipmentId,
        driverId: input.driverId,
        merchantId: input.merchantId,
        amountMinor: input.amountMinor,
        currency: input.currency,
        collectedAt: input.collectedAt,
        ledgerTransactionId: transactionId,
      })
      .onConflictDoNothing({ target: [codCollections.tenantId, codCollections.shipmentId] })
      .returning({ id: codCollections.id });
    if (claimed.length === 0) {
      return false;
    }

    await this.ledger.postTransaction(tx, {
      transactionId,
      tenantId: input.tenantId,
      entryType: "COD_COLLECTED",
      currency: input.currency,
      shipmentId: input.shipmentId,
      occurredAt: input.collectedAt,
      description: "COD collected on delivery",
      ...(input.sourceEventId === undefined ? {} : { sourceEventId: input.sourceEventId }),
      lines: [
        {
          account: driverCash(input.driverId),
          direction: "DEBIT",
          amountMinor: input.amountMinor,
        },
        {
          account: merchantPayable(input.merchantId, input.tenantId),
          direction: "CREDIT",
          amountMinor: input.amountMinor,
        },
      ],
    });
    return true;
  }

  /**
   * Records this driver's collections that the ledger consumer has not reached.
   *
   * `cod.collected` arrives over the event stream, normally within a second. But
   * a driver can deliver the last parcel and hand over the cash inside that
   * second, and a worker that is down all evening would leave every driver's
   * expected amount too low: full, honest handovers would all show a surplus.
   */
  async catchUp(
    tx: TenantTransaction,
    tenantId: string,
    driverId: string,
    currency: string,
  ): Promise<void> {
    const missing = await tx.execute<{
      shipment_id: string;
      merchant_id: string | null;
      amount_minor: string;
      collected_at: string;
    }>(sql`
      select s.id as shipment_id, s.merchant_id, s.cod_amount_minor::text as amount_minor,
             coalesce(p.captured_at, s.updated_at) as collected_at
        from shipments s
        left join pod p on p.tenant_id = s.tenant_id and p.shipment_id = s.id
       where s.tenant_id = ${tenantId}
         and s.last_driver_id = ${driverId}
         and s.currency = ${currency}
         and s.cod_status = 'COLLECTED'
         and not exists (select 1 from cod_collections c
                          where c.tenant_id = s.tenant_id and c.shipment_id = s.id)
       order by s.id`);
    for (const row of missing) {
      await this.record(tx, {
        tenantId,
        shipmentId: row.shipment_id,
        driverId,
        merchantId: row.merchant_id,
        amountMinor: BigInt(row.amount_minor),
        currency,
        collectedAt: new Date(row.collected_at),
      });
    }
  }

  /** Attaches everything the driver still holds to a handover. Returns the parcels. */
  async handOver(
    tx: TenantTransaction,
    input: {
      readonly tenantId: string;
      readonly remittanceId: string;
      readonly driverId: string;
      readonly currency: string;
    },
  ): Promise<string[]> {
    const rows = await tx
      .update(codCollections)
      .set({ remittanceId: input.remittanceId, updatedAt: sql`now()` })
      .where(
        and(
          eq(codCollections.tenantId, input.tenantId),
          eq(codCollections.driverId, input.driverId),
          eq(codCollections.currency, input.currency),
          isNull(codCollections.remittanceId),
          isNull(codCollections.reversedAt),
        ),
      )
      .returning({ shipmentId: codCollections.shipmentId });
    return rows.map((row) => row.shipmentId);
  }

  /** The hub has counted this handover: its parcels can now be paid out (P16). */
  async markRemitted(tx: TenantTransaction, remittanceId: string, at: Date): Promise<string[]> {
    const rows = await tx
      .update(codCollections)
      .set({ remittedAt: at, updatedAt: sql`now()` })
      .where(eq(codCollections.remittanceId, remittanceId))
      .returning({ shipmentId: codCollections.shipmentId });
    return rows.map((row) => row.shipmentId);
  }

  /** Nothing was handed over after all: the parcels' cash is back with the driver. */
  async returnToDriver(tx: TenantTransaction, remittanceId: string): Promise<void> {
    await tx
      .update(codCollections)
      .set({ remittanceId: null, updatedAt: sql`now()` })
      .where(and(eq(codCollections.remittanceId, remittanceId), isNull(codCollections.remittedAt)));
  }

  /**
   * Undoes a collection because the cash goes back to the recipient (a COD
   * dispute). Mirrors the entries actually posted, with one correction: the cash
   * leaves whoever holds it NOW. Once a hub has counted it, that is the hub; the
   * old behaviour credited the driver, who then appeared to be owed money.
   */
  async reverse(
    tx: TenantTransaction,
    input: {
      readonly shipmentId: string;
      readonly description: string;
      readonly actorUserId?: string;
    },
  ): Promise<string> {
    const tenantId = TenantContext.requireTenantId();
    const found = await this.find(tx, input.shipmentId, false);
    if (found === undefined) {
      throw new BusinessRuleError(
        "NO_COD_TO_REVERSE",
        "No COD was collected for this shipment, so there is nothing to reverse.",
      );
    }
    // Driver's account first, then the collection: see LedgerService.lockBalance.
    await this.ledger.lockBalance(tx, tenantId, found.currency, driverCash(found.driverId));
    const collection = (await this.find(tx, input.shipmentId, true)) ?? found;
    if (collection.reversedAt !== null) {
      throw new ConflictError("COD_ALREADY_REVERSED", "This parcel's COD was already reversed.");
    }

    const holder = await this.holderOf(tx, collection);
    const original = await this.ledger.entriesOf(tx, collection.ledgerTransactionId);
    const transactionId = await this.ledger.postTransaction(tx, {
      tenantId,
      entryType: "REVERSAL",
      currency: collection.currency,
      shipmentId: collection.shipmentId,
      description: input.description,
      ...(input.actorUserId === undefined ? {} : { createdByUserId: input.actorUserId }),
      // Balanced by construction: the original was, and every direction is swapped.
      lines: original.map((entry) => ({
        account: entry.account.accountType === "DRIVER_CASH" ? holder : entry.account,
        direction: entry.direction === "DEBIT" ? ("CREDIT" as const) : ("DEBIT" as const),
        amountMinor: entry.amountMinor,
        reversalOfEntryId: entry.id,
      })),
    });
    await tx
      .update(codCollections)
      .set({
        reversedAt: sql`now()`,
        reversalTransactionId: transactionId,
        updatedAt: sql`now()`,
      })
      .where(eq(codCollections.id, collection.id));
    return transactionId;
  }

  /** Whose cash box the collected money is in right now. */
  private async holderOf(tx: TenantTransaction, collection: CodCollection): Promise<AccountRef> {
    if (collection.remittanceId === null) {
      return driverCash(collection.driverId);
    }
    if (collection.remittedAt === null) {
      throw new ConflictError(
        "COD_HANDOVER_IN_PROGRESS",
        "This parcel's cash is in a handover the hub has not counted yet. Confirm or resolve that handover first.",
      );
    }
    const rows = await tx
      .select({ hubId: codRemittances.hubId })
      .from(codRemittances)
      .where(eq(codRemittances.id, collection.remittanceId))
      .limit(1);
    const hubId = rows[0]?.hubId;
    if (hubId === undefined) {
      throw new Error(`Remittance ${collection.remittanceId} of a collection does not exist`);
    }
    return hubCash(hubId);
  }

  private async find(
    tx: TenantTransaction,
    shipmentId: string,
    lock: boolean,
  ): Promise<CodCollection | undefined> {
    const query = tx
      .select()
      .from(codCollections)
      .where(eq(codCollections.shipmentId, shipmentId))
      .limit(1);
    return (lock ? await query.for("update") : await query)[0];
  }
}
