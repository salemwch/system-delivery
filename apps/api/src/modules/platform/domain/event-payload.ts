/**
 * Reading an event payload. It crossed a stream as JSON, so every field is
 * `unknown`: each helper returns the value, or null when it is absent or the
 * wrong shape. The handler decides whether null is an error.
 */

export function payloadString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** A UUID-shaped string. Keeps a malformed id from reaching a uuid column. */
export function payloadUuid(value: unknown): string | null {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(value)
    ? value
    : null;
}

/** A list of UUIDs. One malformed element makes the whole list null. */
export function payloadUuids(value: unknown): string[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const ids = value.map(payloadUuid);
  return ids.every((id) => id !== null) ? ids : null;
}

/** An ISO-8601 instant. */
export function payloadDate(value: unknown): Date | null {
  if (typeof value !== "string") {
    return null;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/** A minor-unit amount: a decimal string, because JSON has no bigint. */
export function payloadBigint(value: unknown): bigint | null {
  if (typeof value === "bigint") {
    return value;
  }
  if (typeof value === "number" && Number.isInteger(value)) {
    return BigInt(value);
  }
  return typeof value === "string" && /^-?\d+$/u.test(value) ? BigInt(value) : null;
}
