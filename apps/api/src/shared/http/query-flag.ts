import { z } from "zod";

/**
 * A yes/no query parameter: `?overdueOnly=true`.
 *
 * ⚠️ Never `z.coerce.boolean()`. It calls `Boolean(value)`, and every non-empty
 * string is truthy, so `?overdueOnly=false` filtered exactly as `true` does.
 *
 * A boolean passes too: a controller validates the query, and the service it
 * calls validates the result again.
 */
export const queryFlag = z.union([
  z.enum(["true", "false"]).transform((value) => value === "true"),
  z.boolean(),
]);
