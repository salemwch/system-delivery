import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";

import { apiBaseUrl, tenantSlug } from "./config";
import { readSession, writeSession } from "./session";
import type { Session } from "./session";
import { LOCALE_HEADER, PATHNAME_HEADER } from "./session-cookie";

/**
 * The server-side API client.
 *
 * ⚠️ Runs ONLY on the server. The browser never holds a bearer token and never
 * learns the API's address: every call originates here, authorised from the
 * encrypted session cookie. That is what makes an XSS in this portal a defacement
 * rather than an account takeover.
 */

const REFRESH_ROUTE = "session/refresh";

/** A request must not hang a merchant's page open indefinitely. */
const REQUEST_TIMEOUT_MS = 10_000;

/**
 * Refresh this long before expiry rather than after a 401.
 *
 * Reacting to a 401 means one request has already failed, and for a POST that
 * means either losing the merchant's work or replaying a mutation. Sixty seconds
 * of slack costs nothing and removes the whole class of problem.
 */
const REFRESH_SKEW_MS = 60_000;

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** Field-level problems from the API's RFC 9457 body, for form display. */
    readonly fieldErrors: Readonly<Record<string, string>> = {},
  ) {
    super(message);
    this.name = "ApiError";
  }
}

interface RequestOptions {
  readonly method?: "GET" | "POST" | "PATCH" | "DELETE";
  readonly body?: unknown;
  /**
   * Required on every mutation (CLAUDE.md: "every mutating endpoint:
   * Idempotency-Key"). Generated per user action, so a double-submitted form
   * creates one shipment rather than two.
   */
  readonly idempotencyKey?: string;
}

/** The tenant id, resolved once from the configured slug and cached per process. */
let cachedTenant: string | null = null;
let resolving: Promise<string> | null = null;

async function tenantId(): Promise<string> {
  if (cachedTenant !== null) {
    return cachedTenant;
  }
  // Coalesced, so N concurrent cold requests issue ONE lookup rather than N.
  resolving ??= resolveTenant().finally(() => {
    resolving = null;
  });
  return resolving;
}

async function resolveTenant(): Promise<string> {
  const response = await fetch(
    `${apiBaseUrl()}/v1/tenants/by-slug/${encodeURIComponent(tenantSlug())}`,
    {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      cache: "no-store",
    },
  );
  if (!response.ok) {
    throw new Error(`cannot resolve tenant "${tenantSlug()}": ${String(response.status)}`);
  }
  const body: unknown = await response.json();
  const id = typeof body === "object" && body !== null ? (body as { id?: unknown }).id : undefined;
  if (typeof id !== "string") {
    throw new Error("tenant lookup returned no id");
  }
  cachedTenant = id;
  return id;
}

/** The courier's display name, for the portal header. */
export async function courierName(): Promise<string> {
  const response = await fetch(
    `${apiBaseUrl()}/v1/tenants/by-slug/${encodeURIComponent(tenantSlug())}`,
    {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      // Cached for an hour: a courier does not rename itself often, and this is on
      // every page's header.
      next: { revalidate: 3_600 },
    },
  );
  if (!response.ok) {
    return "";
  }
  const body: unknown = await response.json();
  const name = typeof body === "object" && body !== null ? (body as { name?: unknown }).name : "";
  return typeof name === "string" ? name : "";
}

/** A missing row is a 404 page. So is someone else's: the API cannot tell them apart (I24). */
export async function orNotFound<T>(request: Promise<T>): Promise<T> {
  try {
    return await request;
  } catch (error) {
    if (error instanceof ApiError && [400, 403, 404].includes(error.status)) {
      notFound();
    }
    throw error;
  }
}

/**
 * Calls the API as the signed-in merchant, refreshing the access token first if
 * it is about to expire.
 */
export async function apiFetch<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const session = await currentSession();
  return callWith<T>(session.accessToken, path, options);
}

/**
 * Fetches a non-JSON body — currently the printable delivery dockets.
 *
 * Separate from {@link apiFetch} because that one parses JSON and would throw
 * on the HTML these endpoints return. The session handling is identical, so a
 * document request cannot skip the auth path.
 */
export async function apiFetchText(path: string): Promise<string> {
  const session = await currentSession();
  const response = await fetch(`${apiBaseUrl()}${path}`, {
    headers: {
      accept: "text/html",
      authorization: `Bearer ${session.accessToken}`,
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    cache: "no-store",
  });
  if (!response.ok) {
    throw await toApiError(response);
  }
  return response.text();
}

/**
 * The live session, or a redirect. NEVER refreshes here.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY REFRESHING IN THIS FUNCTION DESTROYED SESSIONS
 *
 * It used to call `refresh()` and then `writeSession()`. Both halves are wrong
 * in a Server Component:
 *
 *   1. `cookies().set()` THROWS during a render — Next allows it only in a
 *      Server Action or a Route Handler. So the rotated token was never stored.
 *   2. The API rotates refresh tokens and treats a second use of one as theft:
 *      `auth.service` revokes the ENTIRE token family with
 *      `revokeReason: 'REUSE_DETECTED'`.
 *
 * Together: a page render consumed the refresh token, failed to persist the new
 * one, and left the old — already spent — token in the cookie. The next request
 * presented it again, the API called that reuse, and every session for that
 * user was revoked. From then on `refresh()` returned null forever and the app
 * served a 500 on every page. Not a transient error: a self-inflicted lockout
 * that survives a restart.
 *
 * So rotation lives in ONE place that is allowed to write cookies — the
 * `session/refresh` Route Handler — and this function only ever redirects to
 * it. A render never spends a token it cannot save.
 * ─────────────────────────────────────────────────────────────────────────────
 */
async function currentSession(): Promise<Session> {
  const session = await readSession();
  if (session === null) {
    // `return`, not a bare call: TypeScript does not treat the statements after
    // an awaited `Promise<never>` as unreachable, so `session` would stay
    // nullable below. Returning it both narrows and states the intent.
    return redirectToLogin();
  }
  if (session.expiresAt - REFRESH_SKEW_MS > Date.now()) {
    return session;
  }

  // Expired. A Server Action MAY write cookies, so it can rotate in place and
  // carry on — which matters: redirecting out of an action throws away whatever
  // the user just submitted. A form filled in for two minutes came back blank
  // with no error, looking to the user like the button did nothing.
  //
  // A render cannot write cookies, so it hands off to the route handler.
  if (await canPersistCookies(session)) {
    const refreshed = await refresh(session);
    if (refreshed === null) {
      return redirectToLogin();
    }
    await writeSession(refreshed);
    return refreshed;
  }
  return redirectToRefresh();
}

/**
 * Whether this context may write cookies — true in a Server Action or Route
 * Handler, false during a render.
 *
 * Probed by re-writing the session that is ALREADY there. Deliberately a no-op
 * write: the alternative is to refresh first and discover on failure that the
 * rotated token cannot be stored, which is precisely the sequence that burns a
 * single-use token and gets the whole family revoked.
 *
 * Next exposes no flag for this, and there is no way to ask without trying.
 */
async function canPersistCookies(session: Session): Promise<boolean> {
  try {
    await writeSession(session);
    return true;
  } catch {
    return false;
  }
}

/**
 * Who is really asking. The API records an address with each sign-in and each
 * audited change, and would otherwise record this server's own.
 */
async function visitor(): Promise<Record<string, string>> {
  const chain = (await headers()).get("x-forwarded-for");
  return chain === null ? {} : { "x-forwarded-for": chain };
}

/** The locale and path the proxy recorded for this request. */
async function requestContext(): Promise<{ locale: string; path: string }> {
  const requestHeaders = await headers();
  const locale = requestHeaders.get(LOCALE_HEADER) ?? "fr";
  return { locale, path: requestHeaders.get(PATHNAME_HEADER) ?? `/${locale}` };
}

async function redirectToLogin(): Promise<never> {
  const { locale } = await requestContext();
  redirect(`/${locale}/login`);
}

async function redirectToRefresh(): Promise<never> {
  const { locale, path } = await requestContext();
  redirect(`/${locale}/${REFRESH_ROUTE}?next=${encodeURIComponent(path)}`);
}

/**
 * Exchanges the refresh token for a new session.
 *
 * ⚠️ Call ONLY from a context that can persist the result. The API rotates the
 * token, so a caller that cannot store the replacement burns the session.
 */
export async function refresh(session: Session): Promise<Session | null> {
  try {
    const response = await fetch(`${apiBaseUrl()}/v1/auth/refresh`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        ...(await visitor()),
      },
      body: JSON.stringify({
        tenantId: session.tenantId,
        refreshToken: session.refreshToken,
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      cache: "no-store",
    });
    if (!response.ok) {
      // A reused or revoked refresh token lands here. The API treats reuse as a
      // compromise and kills the family, which is exactly right — the merchant
      // signs in again.
      return null;
    }
    return toSession(await response.json());
  } catch {
    return null;
  }
}

async function callWith<T>(accessToken: string, path: string, options: RequestOptions): Promise<T> {
  const method = options.method ?? "GET";
  const headers: Record<string, string> = {
    accept: "application/json",
    authorization: `Bearer ${accessToken}`,
    ...(await visitor()),
  };
  if (options.body !== undefined) {
    headers["content-type"] = "application/json";
  }
  if (options.idempotencyKey !== undefined) {
    headers["idempotency-key"] = options.idempotencyKey;
  }

  const response = await fetch(`${apiBaseUrl()}${path}`, {
    method,
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    // A merchant's own data changes as couriers move parcels. Nothing here is
    // cacheable without showing stale statuses.
    cache: "no-store",
  });

  if (response.status === 401) {
    return redirectToRefresh();
  }
  if (!response.ok) {
    throw await toApiError(response);
  }
  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

/**
 * Turns an RFC 9457 problem document into an error a form can display.
 *
 * The API returns `errors: [{ field, code, detail }]` for validation failures;
 * flattening them to `field -> message` is what a form needs to put a message
 * next to the input that caused it.
 */
async function toApiError(response: Response): Promise<ApiError> {
  let code = "UNKNOWN";
  let detail = `Request failed with status ${String(response.status)}`;
  const fieldErrors: Record<string, string> = {};

  try {
    const body: unknown = await response.json();
    if (typeof body === "object" && body !== null) {
      const problem = body as {
        code?: unknown;
        detail?: unknown;
        errors?: unknown;
      };
      if (typeof problem.code === "string") code = problem.code;
      if (typeof problem.detail === "string") detail = problem.detail;
      if (Array.isArray(problem.errors)) {
        for (const entry of problem.errors) {
          if (typeof entry === "object" && entry !== null) {
            const { field, detail: message } = entry as { field?: unknown; detail?: unknown };
            if (typeof field === "string" && typeof message === "string") {
              fieldErrors[field] = message;
            }
          }
        }
      }
    }
  } catch {
    // Not a problem document — the status and a generic message are all we have.
  }
  return new ApiError(response.status, code, detail, fieldErrors);
}

/** Signs in, returning a session ready to be sealed into the cookie. */
export async function login(email: string, password: string): Promise<Session> {
  const id = await tenantId();
  const response = await fetch(`${apiBaseUrl()}/v1/auth/login`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
      ...(await visitor()),
    },
    body: JSON.stringify({ tenantId: id, email, password }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    cache: "no-store",
  });
  if (!response.ok) {
    throw await toApiError(response);
  }
  return toSession(await response.json());
}

function toSession(body: unknown): Session {
  if (typeof body !== "object" || body === null) {
    throw new Error("malformed session response");
  }
  const b = body as {
    accessToken?: unknown;
    refreshToken?: unknown;
    expiresIn?: unknown;
    user?: { id?: unknown; tenantId?: unknown; roles?: unknown; permissions?: unknown };
  };
  if (
    typeof b.accessToken !== "string" ||
    typeof b.refreshToken !== "string" ||
    typeof b.expiresIn !== "number" ||
    typeof b.user?.id !== "string" ||
    typeof b.user.tenantId !== "string"
  ) {
    throw new Error("malformed session response");
  }
  return {
    accessToken: b.accessToken,
    refreshToken: b.refreshToken,
    tenantId: b.user.tenantId,
    userId: b.user.id,
    roles: Array.isArray(b.user.roles) ? b.user.roles.filter(isString) : [],
    permissions: Array.isArray(b.user.permissions) ? b.user.permissions.filter(isString) : [],
    expiresAt: Date.now() + b.expiresIn * 1_000,
  };
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}
