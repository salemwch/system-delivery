import type { NextRequest, NextResponse } from "next/server";

import { toLocale } from "@/lib/i18n";
import { printable } from "@/lib/printable";

/** The printable facture or avoir. */
export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ locale: string; id: string }> },
): Promise<NextResponse> {
  const { locale, id } = await context.params;
  return printable(`/v1/invoices/${encodeURIComponent(id)}/document?locale=${toLocale(locale)}`);
}
