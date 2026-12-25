import type { NextRequest, NextResponse } from "next/server";

import { toLocale } from "@/lib/i18n";
import { printable } from "@/lib/printable";

/** The payment note (bon de paiement) for one payment. */
export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ locale: string; id: string }> },
): Promise<NextResponse> {
  const { locale, id } = await context.params;
  return printable(
    `/v1/finance/settlements/${encodeURIComponent(id)}/payment-note?locale=${toLocale(locale)}`,
  );
}
