import type { NextRequest, NextResponse } from "next/server";

import { toLocale } from "@/lib/i18n";
import { printable } from "@/lib/printable";

/** The labels for the parcels in `?ids=`, one page per box. */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ locale: string }> },
): Promise<NextResponse> {
  const { locale } = await context.params;
  const query = new URLSearchParams({
    ids: request.nextUrl.searchParams.get("ids") ?? "",
    locale: toLocale(locale),
  });
  return printable(`/v1/shipments/labels?${query.toString()}`);
}
