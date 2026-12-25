import { Injectable } from "@nestjs/common";
import type { CallHandler, ExecutionContext, NestInterceptor } from "@nestjs/common";
import { map } from "rxjs";
import type { Observable } from "rxjs";

import { mayReadCod } from "../domain/permissions.js";
import type { AuthenticatedRequest } from "./request-context.js";

/** Every name an amount to collect travels under: `codAmountMinor`, `deliveredCodMinor`. */
const COD_AMOUNT = /^(?:cod[A-Z]\w*|\w*Cod)Minor$/u;

/**
 * Leaves the amounts to collect out of an answer to somebody who may not read
 * them (docs/01-mvp-scope.md §3: a dispatcher plans routes, not cash).
 *
 * On the whole controller rather than in each response, because it is the route
 * added next year that forgets. The screens already hid these amounts; anyone who
 * opened the browser's network panel could read them.
 *
 * `null`, not absent: the client can tell "you may not see this" from a parcel
 * with nothing to collect, which is "0".
 */
@Injectable()
export class CodVisibilityInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler<unknown>): Observable<unknown> {
    const { principal } = context.switchToHttp().getRequest<AuthenticatedRequest>();
    return principal !== undefined && mayReadCod(principal.permissions)
      ? next.handle()
      : next.handle().pipe(map(withoutCodAmounts));
  }
}

function withoutCodAmounts(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(withoutCodAmounts);
  }
  if (typeof value !== "object" || value === null || value instanceof Date) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, inner]) => [
      key,
      COD_AMOUNT.test(key) ? null : withoutCodAmounts(inner),
    ]),
  );
}
