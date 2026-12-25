import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { toLocale } from "@/lib/i18n";
import { printable } from "@/lib/printable";

/** The API's document names. A table, so no other path segment gets through. */
const TYPES: ReadonlySet<string> = new Set(["delivery-note", "consignment-note", "return-note"]);

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ locale: string; id: string; type: string }> },
): Promise<NextResponse> {
  const { locale, id, type } = await context.params;
  if (!TYPES.has(type)) {
    return new NextResponse("Unknown document type", { status: 404 });
  }
  return printable(
    `/v1/shipments/${encodeURIComponent(id)}/documents/${type}?locale=${toLocale(locale)}`,
  );
}
