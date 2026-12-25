/**
 * The LIKE pattern for "contains this text". `%`, `_` and `\` in what somebody
 * typed are matched as themselves: a search for `50%` is not a search for all.
 */
export function containsPattern(text: string): string {
  return `%${text.replace(/[\\%_]/gu, (character) => `\\${character}`)}%`;
}
