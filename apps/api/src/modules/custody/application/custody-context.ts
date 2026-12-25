import { ForbiddenError, NotFoundError } from "../../../shared/errors/index.js";

/** Who is acting, and the hubs they work at. Always from the token, never from a body. */
export interface CustodyContext {
  readonly actorId: string;
  /** Empty means every hub (docs/02-domain-model.md §3.2). */
  readonly hubScope: readonly string[];
}

interface Endpoints {
  readonly fromHubId: string | null;
  readonly toHubId: string | null;
}

/** Another hub does not exist for someone limited to their own. */
export function assertWorksAt(ctx: CustodyContext, hubId: string): void {
  if (!worksAt(ctx, hubId)) {
    throw new NotFoundError("Hub");
  }
}

/** The people at either end of a manifest can see it; nobody else can. */
export function assertSees(ctx: CustodyContext, manifest: Endpoints): void {
  if (!worksAt(ctx, manifest.fromHubId) && !worksAt(ctx, manifest.toHubId)) {
    throw new NotFoundError("Manifest");
  }
}

/** Filled, sealed and sent by the hub it leaves. A driver's return is prepared where it lands. */
export function assertSends(ctx: CustodyContext, manifest: Endpoints): void {
  assertSees(ctx, manifest);
  if (!worksAt(ctx, manifest.fromHubId ?? manifest.toHubId)) {
    throw new ForbiddenError("Only the hub this manifest leaves can prepare it.");
  }
}

/** Counted, explained and closed by the hub it reaches. */
export function assertReceives(ctx: CustodyContext, manifest: Endpoints): void {
  assertSees(ctx, manifest);
  if (!worksAt(ctx, receivingHubOf(manifest))) {
    throw new ForbiddenError("Only the hub this manifest arrives at can receive it.");
  }
}

/** Where the parcels land. A transfer with no destination stays in its own building. */
export function receivingHubOf(manifest: Endpoints): string | null {
  return manifest.toHubId ?? manifest.fromHubId;
}

function worksAt(ctx: CustodyContext, hubId: string | null): boolean {
  return ctx.hubScope.length === 0 || (hubId !== null && ctx.hubScope.includes(hubId));
}
