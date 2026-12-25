import { describe, expect, it } from "vitest";

import { nextWorkingWindow } from "../src/lib/pickup-window";

const TUNIS = "Africa/Tunis";
const at = (iso: string, weekend: readonly number[]) =>
  nextWorkingWindow(TUNIS, weekend, new Date(iso));

describe("the pickup window a form opens on", () => {
  it("is tomorrow morning", () => {
    // A Tuesday.
    expect(at("2027-03-09T10:00:00Z", [7])).toEqual({
      from: "2027-03-10T09:00",
      to: "2027-03-10T12:00",
    });
  });

  it("skips the days nobody works", () => {
    // A Saturday: tomorrow is Sunday.
    expect(at("2027-03-13T10:00:00Z", [7]).from).toBe("2027-03-15T09:00");
    // A Thursday, for a courier closed on Friday and Saturday.
    expect(at("2027-03-11T10:00:00Z", [5, 6]).from).toBe("2027-03-14T09:00");
  });

  it("counts days in the courier's zone, not the server's", () => {
    // 23:30 UTC on Tuesday is already Wednesday in Tunis, so tomorrow is Thursday.
    expect(at("2027-03-09T23:30:00Z", [7]).from).toBe("2027-03-11T09:00");
  });
});
