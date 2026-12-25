/**
 * The marks on the live map, drawn once and used twice: as images in WebGL and in
 * the legend beside it. Shape tells them apart before colour does.
 */
const circle = (fill: string, stroke: string, inside = "") =>
  `<circle cx="16" cy="16" r="12" fill="${fill}" stroke="${stroke}" stroke-width="3"/>${inside}`;
const mark = (path: string) =>
  `<path d="${path}" fill="none" stroke="#fff" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>`;

const DRAWINGS = {
  driver: `<path d="M16 2 28 29 16 23 4 29Z" fill="#0b6bcb" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/>`,
  hub: `<path d="M4 29V13L16 4l12 9v16Z" fill="#1e293b" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/><path d="M12 29v-9h8v9" fill="#fff"/>`,
  waiting: `<rect x="5" y="5" width="22" height="22" rx="4" fill="#fff" stroke="#475569" stroke-width="3"/><path d="M5 13h22M16 5v8" stroke="#475569" stroke-width="3"/>`,
  review: `<path d="M16 3 30 28H2Z" fill="#f59e0b" stroke="#fff" stroke-width="2" stroke-linejoin="round"/><path d="M16 12v7M16 23.5v.5" stroke="#1e293b" stroke-width="3" stroke-linecap="round"/>`,
  PENDING: circle("#fff", "#0b6bcb"),
  ARRIVED: circle("#fff", "#0b6bcb", `<circle cx="16" cy="16" r="5" fill="#0b6bcb"/>`),
  COMPLETED: circle("#15803d", "#fff", mark("M10.5 16.5 14.5 20.5 21.5 12")),
  FAILED: circle("#b91c1c", "#fff", mark("M11.5 11.5 20.5 20.5M20.5 11.5 11.5 20.5")),
  SKIPPED: circle("#64748b", "#fff", mark("M10.5 16h11")),
} as const;

export type Pin = keyof typeof DRAWINGS;

export const STOP_PINS = ["PENDING", "ARRIVED", "COMPLETED", "FAILED", "SKIPPED"] as const;
export const ALL_PINS: readonly Pin[] = ["driver", "hub", "waiting", "review", ...STOP_PINS];

/** A stop of a status this console does not know is still a stop to make. */
export function stopPin(status: string): Pin {
  return STOP_PINS.find((pin) => pin === status) ?? "PENDING";
}

export function pinImage(pin: Pin): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 32 32">${DRAWINGS[pin]}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
