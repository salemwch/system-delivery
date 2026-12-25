import { NextResponse } from "next/server";

import { ApiError, apiFetchText } from "./api";

/**
 * Serves one of the API's printable pages from the portal's own address.
 *
 * Never a link to the API: it needs the merchant's token, which lives only in
 * the sealed cookie, so the browser would be refused.
 */
export async function printable(path: string): Promise<NextResponse> {
  try {
    return new NextResponse(await apiFetchText(path), {
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
    });
  } catch (error) {
    if (error instanceof ApiError) {
      return new NextResponse(error.message, { status: error.status });
    }
    throw error;
  }
}
