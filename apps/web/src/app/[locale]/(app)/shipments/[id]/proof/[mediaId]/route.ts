import { NextResponse } from "next/server";
import { z } from "zod";

import { ApiError, apiFetch } from "@/lib/api";

const FETCH_TIMEOUT_MS = 15_000;

/**
 * A picture taken at the door, from the console's own address.
 *
 * The API answers with a link to the private store that works for five minutes.
 * It is followed here, so the page needs no permission to load images from
 * another host and the link never reaches a browser's history.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ mediaId: string }> },
): Promise<NextResponse> {
  const id = z.uuid().safeParse((await params).mediaId);
  if (!id.success) {
    return new NextResponse(null, { status: 404 });
  }
  try {
    const media = await apiFetch<{ viewUrl: string | null; contentType: string }>(
      `/v1/media/${id.data}`,
    );
    if (media.viewUrl === null) {
      return new NextResponse(null, { status: 404 });
    }
    const image = await fetch(media.viewUrl, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      cache: "no-store",
    });
    if (!image.ok || image.body === null) {
      return new NextResponse(null, { status: 502 });
    }
    return new NextResponse(image.body, {
      headers: {
        // The type the API verified from the file's own bytes, not the store's word.
        "content-type": media.contentType,
        "x-content-type-options": "nosniff",
        "cache-control": "private, no-store",
      },
    });
  } catch (error) {
    if (error instanceof ApiError) {
      return new NextResponse(null, { status: error.status });
    }
    throw error;
  }
}
