import { createHmac, timingSafeEqual } from "node:crypto";

/** 128 bits: half of SHA-256, the shortest truncation RFC 2104 §5 allows. */
const SIGNATURE_BYTES = 16;

/** The one parcel a tracking link opens. */
export interface TrackedParcel {
  readonly tenantId: string;
  readonly trackingNumber: string;
}

/**
 * Proof that a tracking link came from us: `<expiry>.<signature>`.
 *
 * Short on purpose. The courier and the parcel are already in the link's path, so
 * the token signs them without repeating them: the link travels in an SMS, and an
 * Arabic SMS is paid for every 70 characters.
 */
export function signTrackingToken(parcel: TrackedParcel, expiresAt: Date, secret: string): string {
  const expiry = Math.floor(expiresAt.getTime() / 1000).toString(36);
  return `${expiry}.${signatureOf(parcel, expiry, secret).toString("base64url")}`;
}

/** Whether the token was signed for this parcel and has not expired. */
export function isTrackingTokenValid(
  token: string,
  parcel: TrackedParcel,
  now: Date,
  secret: string,
): boolean {
  const [expiry, signature, ...rest] = token.split(".");
  if (expiry === undefined || signature === undefined || rest.length > 0) {
    return false;
  }
  const given = Buffer.from(signature, "base64url");
  const expected = signatureOf(parcel, expiry, secret);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return false;
  }
  return Number.parseInt(expiry, 36) * 1000 > now.getTime();
}

function signatureOf(parcel: TrackedParcel, expiry: string, secret: string): Buffer {
  return createHmac("sha256", secret)
    .update(`${parcel.tenantId}:${parcel.trackingNumber}:${expiry}`)
    .digest()
    .subarray(0, SIGNATURE_BYTES);
}
