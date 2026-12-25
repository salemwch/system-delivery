/** A point on the map, in degrees. */
export interface Position {
  readonly lat: number;
  readonly lng: number;
}

const DEGREES = String.raw`-?\d{1,3}(?:\.\d+)?`;

/**
 * Where each kind of Google Maps link keeps the point, best first. `!3d…!4d…` is
 * the place itself; `@…` is only the middle of the screen it was copied from.
 */
const IN_LINK = [
  new RegExp(`!3d(${DEGREES})!4d(${DEGREES})`, "u"),
  new RegExp(`[?&](?:q|query|ll|destination)=(?:loc:)?(${DEGREES}),\\s*(${DEGREES})`, "u"),
  new RegExp(`/(?:place|search|dir)/(${DEGREES}),\\s*\\+?(${DEGREES})`, "u"),
  new RegExp(`@(${DEGREES}),(${DEGREES})`, "u"),
];

const PAIR = new RegExp(`^(${DEGREES})\\s*[,;\\s]\\s*(${DEGREES})$`, "u");
/** `36,8625 10,1956` or `36,8625; 10,1956`: decimals as a French keyboard writes them. */
const COMMA_PAIR = /^(-?\d{1,3},\d+)\s*[;\s]\s*(-?\d{1,3},\d+)$/u;

/**
 * Reads what a dispatcher pastes: a Google Maps link sent by the customer, or
 * two numbers. Null when no point can be read from it, never a guess.
 */
export function parsePosition(input: string): Position | null {
  const text = input.trim();
  if (/^https?:\/\//iu.test(text)) {
    const link = decoded(text);
    for (const pattern of IN_LINK) {
      const found = pattern.exec(link);
      if (found !== null) {
        return within(found[1], found[2]);
      }
    }
    return null;
  }
  const comma = COMMA_PAIR.exec(text);
  if (comma !== null) {
    return within(comma[1]?.replace(",", "."), comma[2]?.replace(",", "."));
  }
  const pair = PAIR.exec(text);
  return pair === null ? null : within(pair[1], pair[2]);
}

function decoded(link: string): string {
  try {
    return decodeURIComponent(link);
  } catch {
    // A stray "%" in a pasted link: read it as it is.
    return link;
  }
}

function within(lat: string | undefined, lng: string | undefined): Position | null {
  const position = { lat: Number(lat), lng: Number(lng) };
  return Math.abs(position.lat) <= 90 && Math.abs(position.lng) <= 180 ? position : null;
}
