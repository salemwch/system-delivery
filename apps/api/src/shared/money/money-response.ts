/**
 * An amount on the wire (docs/05 §2). A decimal STRING of minor units:
 * `JSON.stringify` throws on a bigint, and a JSON number loses digits past 2^53.
 */
export interface MoneyResponse {
  readonly amountMinor: string;
  readonly currency: string;
  readonly currencyExponent: number;
}

export function toMoney(
  amountMinor: bigint,
  currency: string,
  currencyExponent: number,
): MoneyResponse {
  return { amountMinor: amountMinor.toString(), currency, currencyExponent };
}
