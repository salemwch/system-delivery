import type { Locale } from "./i18n";

/** One text in every language, side by side: a missing translation does not compile. */
export type Copy = readonly [ar: string, fr: string, en: string];

const POSITION = { ar: 0, fr: 1, en: 2 } as const satisfies Record<Locale, number>;

export function inLocale(copy: Copy, locale: Locale): string {
  return copy[POSITION[locale]];
}

/** A screen's whole vocabulary in one language: `const t = translate(FINANCE, locale)`. */
export function translate<K extends string>(
  table: Readonly<Record<K, Copy>>,
  locale: Locale,
): Readonly<Record<K, string>> {
  const texts: Partial<Record<K, string>> = {};
  for (const key in table) {
    texts[key] = table[key][POSITION[locale]];
  }
  return texts as Record<K, string>;
}
