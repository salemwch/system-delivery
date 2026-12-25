import { describe, expect, it } from "vitest";

import { addressLines, streetLine } from "../src/modules/directory/index.js";
import { formatDocumentAmount } from "../src/shared/documents/index.js";

/** What a driver, a label and a delivery note read (docs/01-mvp-scope.md §4.2 #2.14). */
describe("printed addresses", () => {
  const typed = (rawInput: string, city: string | null) => ({
    rawInput,
    city,
    normalisedLine1: null,
  });

  it("keeps the street that was typed, without repeating the city", () => {
    expect(addressLines(typed("15 rue Ibn Khaldoun, Tunis", "Tunis"))).toEqual([
      "15 rue Ibn Khaldoun",
      "Tunis",
    ]);
    expect(addressLines(typed("15 rue Ibn Khaldoun", "Tunis"))).toEqual([
      "15 rue Ibn Khaldoun",
      "Tunis",
    ]);
    expect(streetLine(typed("نهج ابن خلدون، تونس", "تونس"))).toBe("نهج ابن خلدون");
  });

  it("prints a city-only address once", () => {
    expect(addressLines(typed("Tunis", "Tunis"))).toEqual(["Tunis"]);
    expect(addressLines(typed("Près du marché central", null))).toEqual(["Près du marché central"]);
  });

  it("prefers the structured street", () => {
    expect(
      addressLines({
        rawInput: "rue de marseile 4",
        normalisedLine1: "4 rue de Marseille",
        normalisedLine2: "Bloc B",
        city: "Tunis",
        postalCode: "1000",
        region: " ",
      }),
    ).toEqual(["4 rue de Marseille", "Bloc B", "1000 Tunis"]);
  });
});

describe("printed amounts", () => {
  it("writes the decimal mark the reader expects", () => {
    expect(formatDocumentAmount(12_500n, 3, "fr")).toBe("12,500");
    expect(formatDocumentAmount(12_500n, 3, "ar")).toBe("12,500");
    expect(formatDocumentAmount(12_500n, 3, "en")).toBe("12.500");
  });

  it("groups thousands without a mark that looks like a decimal", () => {
    expect(formatDocumentAmount(1_250_500n, 3, "fr")).toBe("1\u00a0250,500");
    expect(formatDocumentAmount(1_250_500n, 3, "en")).toBe("1,250.500");
    expect(formatDocumentAmount(-1_234_567n, 0, "fr")).toBe("-1\u00a0234\u00a0567");
  });
});
