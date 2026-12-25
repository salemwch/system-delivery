import { describe, expect, it } from "vitest";

import { pick } from "../src/lib/form-data";
import { toDecimal, toMinorUnits } from "../src/lib/minor-units";
import { amountMinor, phoneNumber, requiredText } from "../src/lib/schemas";

describe("amountMinor", () => {
  it("reads an amount in the currency's own decimals", () => {
    expect(amountMinor(3).parse("12.5")).toBe("12500");
    expect(amountMinor(3).parse("12,5")).toBe("12500");
    expect(amountMinor(2).parse("12.5")).toBe("1250");
  });

  it("refuses more decimals than the currency has instead of dropping them", () => {
    // Counting 12.3456 TND is a typing mistake. Booking 12.345 would hide it.
    expect(amountMinor(3).safeParse("12.3456").success).toBe(false);
    expect(amountMinor(0).safeParse("12.5").success).toBe(false);
  });

  it("refuses a negative, an empty or a grouped amount", () => {
    for (const value of ["-5", "", " ", "1,234.500", "abc"]) {
      expect(amountMinor(3).safeParse(value).success, value).toBe(false);
    }
  });

  it("says a missing amount is required", () => {
    const result = amountMinor(3).safeParse(undefined);
    expect(result.error?.issues[0]?.message).toBe("required");
  });
});

describe("toDecimal", () => {
  it("writes minor units back as a decimal the form accepts", () => {
    for (const minor of ["0", "5", "500", "12345", "1234567890123"]) {
      expect(toMinorUnits(toDecimal(minor, 3), 3)).toBe(minor);
      expect(amountMinor(3).parse(toDecimal(minor, 3))).toBe(minor);
    }
    expect(toDecimal("500", 3)).toBe("0.500");
    expect(toDecimal("500", 0)).toBe("500");
  });
});

describe("shared inputs", () => {
  it("normalises a Tunisian number and refuses a wrong one", () => {
    expect(phoneNumber.parse("24201314")).toBe("+21624201314");
    expect(phoneNumber.safeParse("12").success).toBe(false);
  });

  it("treats blank text as missing", () => {
    expect(requiredText(10).safeParse("   ").error?.issues[0]?.message).toBe("required");
  });

  it("leaves blank fields out, so an optional one is absent rather than empty", () => {
    const form = new FormData();
    form.set("a", " x ");
    form.set("b", "   ");
    expect(pick(form, "a", "b", "c")).toEqual({ a: "x" });
  });
});
