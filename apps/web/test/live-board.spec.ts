import { describe, expect, it } from "vitest";

import { parseFrame } from "../src/lib/live-frames";
import { currentPositions, withFrame } from "../src/lib/live-positions";
import type { Positions } from "../src/lib/live-positions";
import { ALL_PINS, pinImage, stopPin } from "../src/lib/map-pins";

const KARIM = "018f7a99-0000-7000-8000-000000000001";
const SONIA = "018f7a99-0000-7000-8000-000000000002";

function frame(ts: string, id: string, lat: number): string {
  return JSON.stringify({
    op: "positions",
    ts,
    drivers: [{ id, lat, lon: 10.18, hdg: 90, spd: 5, bat: 70 }],
  });
}

function heard(...frames: readonly string[]): Positions {
  return frames.reduce<Positions>((positions, data) => {
    const parsed = parseFrame(data);
    return parsed?.op === "positions" ? withFrame(positions, parsed) : positions;
  }, new Map());
}

const listed = (at: string, driverId: string, lat: number) => ({
  at,
  positions: [{ driverId, lat, lon: 10.18, hdg: null, bat: null, at }],
});

describe("the live board", () => {
  it("reads what the channel says and ignores what it does not know", () => {
    expect(parseFrame(frame("2026-12-25T10:00:00.000Z", KARIM, 36.8))?.op).toBe("positions");
    expect(parseFrame('{"op":"shipment_updated","shipment":{"id":"x"}}')).toEqual({
      op: "shipment_updated",
    });
    for (const data of [
      "",
      "not json",
      "null",
      '{"op":"subscribed","channels":[]}',
      '{"op":"positions"}',
    ]) {
      expect(parseFrame(data), data).toBeNull();
    }
  });

  it("moves a driver on from the list the page was made with", () => {
    const list = listed("2026-12-25T10:00:00.000Z", KARIM, 36.8);
    const now = currentPositions(list, heard(frame("2026-12-25T10:00:05.000Z", KARIM, 36.9)));
    expect(now).toMatchObject([{ driverId: KARIM, lat: 36.9 }]);
  });

  it("shows a driver who came online after the list was made", () => {
    const list = listed("2026-12-25T10:00:00.000Z", KARIM, 36.8);
    const now = currentPositions(list, heard(frame("2026-12-25T10:00:05.000Z", SONIA, 36.7)));
    expect(now.map((position) => position.driverId)).toEqual([KARIM, SONIA]);
  });

  it("drops a driver the newer list no longer has: the channel never says who fell silent", () => {
    const before = heard(frame("2026-12-25T10:00:05.000Z", SONIA, 36.7));
    const now = currentPositions(listed("2026-12-25T10:05:00.000Z", KARIM, 36.8), before);
    expect(now.map((position) => position.driverId)).toEqual([KARIM]);
  });

  it("keeps the newest of a driver's frames", () => {
    const positions = heard(
      frame("2026-12-25T10:00:05.000Z", KARIM, 36.81),
      frame("2026-12-25T10:00:06.000Z", KARIM, 36.82),
    );
    expect(positions.get(KARIM)?.lat).toBe(36.82);
  });
});

describe("the marks on the map", () => {
  it("draws a different picture for each, all of them valid images", () => {
    const images = ALL_PINS.map(pinImage);
    expect(new Set(images).size).toBe(ALL_PINS.length);
    for (const image of images) {
      const svg = decodeURIComponent(image.replace("data:image/svg+xml,", ""));
      expect(svg).toMatch(/^<svg [^>]+>.+<\/svg>$/u);
    }
  });

  it("draws a stop of an unknown status as one still to make", () => {
    expect(stopPin("COMPLETED")).toBe("COMPLETED");
    expect(stopPin("SOMETHING_NEW")).toBe("PENDING");
  });
});
