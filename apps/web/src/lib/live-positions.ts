import type { LivePosition, LivePositions } from "./dispatch-queries";
import type { LiveFrame } from "./live-frames";

export type Positions = ReadonlyMap<string, LivePosition>;

/** The drivers after one more frame from the live channel. */
export function withFrame(
  positions: Positions,
  frame: Extract<LiveFrame, { op: "positions" }>,
): Positions {
  const next = new Map(positions);
  for (const { id, ...rest } of frame.drivers) {
    next.set(id, { ...rest, driverId: id, at: frame.ts });
  }
  return next;
}

/**
 * The API's list, moved on by what the live channel said after it was made.
 *
 * The list decides who is on the map, because only it knows who went offline: the
 * channel tells of a driver who moved, never of one who fell silent.
 */
export function currentPositions(list: LivePositions, heard: Positions): readonly LivePosition[] {
  const current = new Map(list.positions.map((position) => [position.driverId, position]));
  for (const position of heard.values()) {
    if (Date.parse(position.at) > Date.parse(list.at)) {
      current.set(position.driverId, position);
    }
  }
  return [...current.values()];
}
