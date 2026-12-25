/**
 * Reading a submitted form. Every Server Action goes through these, so a file
 * smuggled into a text field or a blank optional is handled one way everywhere.
 */

/** `FormData.get` returns `string | File | null`; a File coerces to "[object File]". */
export function text(formData: FormData, field: string): string {
  const value = formData.get(field);
  return typeof value === "string" ? value : "";
}

/** An optional field: blank means "not provided", never the empty string. */
export function optional(formData: FormData, field: string): string | undefined {
  const value = text(formData, field).trim();
  return value === "" ? undefined : value;
}

/** Spread-friendly optional: `exactOptionalPropertyTypes` forbids `undefined`. */
export function spread(key: string, value: string | undefined): Record<string, string> {
  return value === undefined ? {} : { [key]: value };
}

/**
 * These fields as an object, blanks left out. A schema then sees a missing
 * optional as missing, and reports a missing required one against its own field.
 */
export function pick(formData: FormData, ...fields: string[]): Record<string, string> {
  const picked: Record<string, string> = {};
  for (const field of fields) {
    const value = optional(formData, field);
    if (value !== undefined) {
      picked[field] = value;
    }
  }
  return picked;
}

/**
 * The same for a form that edits something: a box somebody emptied is sent as
 * null, which clears it, where leaving it out would keep the old value.
 */
export function pickOrClear(
  formData: FormData,
  ...fields: string[]
): Record<string, string | null> {
  return Object.fromEntries(fields.map((field) => [field, optional(formData, field) ?? null]));
}

/** One query parameter, left out when blank: a filter nobody set is not sent. */
export function filled(key: string, value: string | undefined): Record<string, string> {
  return spread(key, value?.trim() === "" ? undefined : value?.trim());
}
