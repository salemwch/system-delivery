import { z } from "zod";

/**
 * What the API's dispatcher channel sends (docs/05 §10), as far as the board uses
 * it. A frame it does not know is not an error: the API may learn to say more.
 */
const frame = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("positions"),
    ts: z.iso.datetime(),
    drivers: z.array(
      z.object({
        id: z.uuid(),
        lat: z.number(),
        lon: z.number(),
        hdg: z.number().nullable(),
        bat: z.number().nullable(),
      }),
    ),
  }),
  z.object({ op: z.literal("shipment_updated") }),
  z.object({ op: z.literal("alert") }),
]);
export type LiveFrame = z.infer<typeof frame>;

export function parseFrame(data: string): LiveFrame | null {
  try {
    return frame.safeParse(JSON.parse(data)).data ?? null;
  } catch (error) {
    if (error instanceof SyntaxError) {
      return null;
    }
    throw error;
  }
}
