import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { toLocale } from "@/lib/i18n";
import { printable } from "@/lib/printable";

/**
 * Serves the two operational dockets: bon de distribution (a ROUTE's) and bon de
 * paiement (a SETTLEMENT's). Apart from `/documents`, whose id is a shipment.
 *
 * A table rather than string interpolation: the kind arrives from the URL, and
 * building a path from it would let any segment through to the API.
 */
const NOTES: Readonly<Record<string, (id: string) => string>> = {
  distribution: (id) => `/v1/routes/${encodeURIComponent(id)}/distribution-note`,
  payment: (id) => `/v1/finance/settlements/${encodeURIComponent(id)}/payment-note`,
};

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ locale: string; kind: string; id: string }> },
): Promise<NextResponse> {
  const { locale, kind, id } = await context.params;
  const path = NOTES[kind];
  if (path === undefined) {
    return new NextResponse("Unknown note type", { status: 404 });
  }
  return printable(`${path(id)}?locale=${toLocale(locale)}`);
}
