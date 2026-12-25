import { NextResponse } from "next/server";

import { ApiError, apiFetchText } from "./api";

/**
 * Serves one of the API's printable pages from the console's own address.
 *
 * A proxy, not a redirect: the API needs a bearer token that lives only in the
 * sealed cookie, and sending the browser there would put a token in client
 * JavaScript. The page is self-contained HTML with inline styles and NO scripts,
 * already laid out for paper.
 *
 * Never cached: each one is a snapshot of something that is still changing. The
 * API's own refusal passes through, because "you may not" and "no such thing"
 * call for different answers.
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
