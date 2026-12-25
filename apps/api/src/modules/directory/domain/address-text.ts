/** The parts of an address a person reads. `AddressView` satisfies it. */
export interface AddressText {
  readonly rawInput: string;
  readonly normalisedLine1: string | null;
  readonly normalisedLine2?: string | null;
  readonly city: string | null;
  readonly region?: string | null;
  readonly postalCode?: string | null;
}

/**
 * The street line: the structured one, else what the sender typed.
 *
 * ⚠️ Never the city alone. Most addresses here are one line of free text plus a
 * city, and showing only the structured parts sent drivers to "Tunis" with the
 * street missing. What was typed often ends with the city; it is not repeated.
 */
export function streetLine(address: AddressText): string {
  const structured = address.normalisedLine1?.trim() ?? "";
  if (structured !== "") {
    return structured;
  }
  const typed = address.rawInput.trim();
  const city = address.city?.trim() ?? "";
  if (city === "" || !typed.toLowerCase().endsWith(city.toLowerCase())) {
    return typed;
  }
  const street = typed.slice(0, typed.length - city.length).replace(/[\s,،-]+$/u, "");
  return street === "" ? typed : street;
}

/** The whole address, one printable line per entry. */
export function addressLines(address: AddressText): readonly string[] {
  const street = streetLine(address);
  const place = [address.postalCode, address.city].filter(isWritten).join(" ");
  return [street, address.normalisedLine2, place, address.region]
    .filter(isWritten)
    .filter((line, index, lines) => lines.indexOf(line) === index);
}

function isWritten(value: string | null | undefined): value is string {
  return value !== null && value !== undefined && value.trim() !== "";
}
