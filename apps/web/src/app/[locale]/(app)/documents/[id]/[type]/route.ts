import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { toLocale } from "@/lib/i18n";
import { printable } from "@/lib/printable";

/** Serves a delivery docket: bon de livraison, bon d'envoi, bon de retour. */

/** What the API accepts. Checked here so no other path segment gets through. */
const DOCUMENT_TYPES: ReadonlySet<string> = new Set([
  "delivery-note",
  "consignment-note",
  "return-note",
]);

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ locale: string; id: string; type: string }> },
): Promise<NextResponse> {
  const { locale, id, type } = await context.params;
  if (!DOCUMENT_TYPES.has(type)) {
    return new NextResponse("Unknown document type", { status: 404 });
  }
  return printable(
    `/v1/shipments/${encodeURIComponent(id)}/documents/${type}?locale=${toLocale(locale)}`,
  );
}
