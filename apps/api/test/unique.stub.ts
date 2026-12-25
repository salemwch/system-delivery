let issued = 0;

/** A Tunisian mobile number no other call in this file got. Random ones collide. */
export function nextPhone(): string {
  issued += 1;
  return `+2162${String(issued).padStart(7, "0")}`;
}

/** A plate, code or reference, unique in this file in the same way. */
export function nextCode(prefix: string): string {
  issued += 1;
  return `${prefix}-${String(issued).padStart(5, "0")}`;
}
