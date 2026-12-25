import { describe, expect, it } from "vitest";

import {
  isTrackingTokenValid,
  signTrackingToken,
} from "../src/modules/platform/domain/tracking-token.js";

describe("a tracking link's token", () => {
  const secret = "s".repeat(32);
  const parcel = { tenantId: "courier-a", trackingNumber: "TN-1" };
  const now = new Date("2026-12-25T10:00:00Z");
  const later = new Date("2027-01-24T10:00:00Z");
  const token = signTrackingToken(parcel, later, secret);
  const opens = (given: string, at = now, key = secret): boolean =>
    isTrackingTokenValid(given, parcel, at, key);

  it("opens its own parcel until it expires", () => {
    expect(opens(token)).toBe(true);
    expect(opens(token, later)).toBe(false);
  });

  it("opens nothing else", () => {
    for (const other of [
      { ...parcel, trackingNumber: "TN-2" },
      { ...parcel, tenantId: "courier-b" },
    ]) {
      expect(isTrackingTokenValid(token, other, now, secret)).toBe(false);
    }
    expect(opens(token, now, "x".repeat(32))).toBe(false);
  });

  it("cannot be given a longer life, or shortened to nothing", () => {
    const [expiry, signature] = token.split(".");
    expect(opens(`zzzzzz.${signature ?? ""}`)).toBe(false);
    for (const broken of ["", ".", `${expiry ?? ""}.`, `${expiry ?? ""}.AAAA`, `${token}.x`]) {
      expect(opens(broken)).toBe(false);
    }
  });

  it("is short enough for an SMS", () => {
    expect(token.length).toBeLessThanOrEqual(30);
  });
});
