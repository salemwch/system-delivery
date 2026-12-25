import { apiBaseUrl } from "@/lib/config";
import { P } from "@/lib/permissions";
import { hasPermission, readSession } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Well below the minute after which a proxy cuts a silent connection. */
const PING_EVERY_MS = 25_000;

/**
 * The live board's events, from this app's own address.
 *
 * The API speaks WebSocket and wants the access token. Opening it from the page
 * would put that token in browser JavaScript, which nothing in this console does,
 * so the server holds the socket and passes its frames on as server-sent events.
 *
 * It never renews the session: the socket ends with its token, the browser
 * reconnects, and by then the board's own refresh has stored a new one. Two
 * places renewing at once would spend one refresh token twice, which the API
 * rightly takes for theft.
 */
export async function GET(request: Request): Promise<Response> {
  const session = await readSession();
  if (
    session === null ||
    session.expiresAt <= Date.now() ||
    !hasPermission(session, P.DRIVER_LOCATION_LIVE)
  ) {
    return new Response(null, { status: 401 });
  }

  const socket = openSocket(session.accessToken);
  const encoder = new TextEncoder();
  let ping: NodeJS.Timeout | undefined;
  let open = true;

  /** Both ends at once, whichever went first. */
  const stop = (): boolean => {
    const first = open;
    open = false;
    clearInterval(ping);
    socket.close();
    return first;
  };

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const say = (text: string) => {
        if (open) {
          controller.enqueue(encoder.encode(text));
        }
      };
      const finish = () => {
        if (stop()) {
          controller.close();
        }
      };
      ping = setInterval(() => {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ op: "ping" }));
        }
        say(": still here\n\n");
      }, PING_EVERY_MS);
      socket.addEventListener("open", () => {
        // The whole fleet, not the visible part: a courier has a few hundred
        // drivers at most, and one frame a second carries them all.
        socket.send(JSON.stringify({ op: "subscribe", channels: ["drivers:viewport"] }));
      });
      socket.addEventListener("message", ({ data }) => {
        if (typeof data === "string") {
          say(`data: ${data}\n\n`);
        }
      });
      socket.addEventListener("close", finish);
      socket.addEventListener("error", finish);
      request.signal.addEventListener("abort", finish);
    },
    // The browser left: the stream is already closed on that side.
    cancel() {
      stop();
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store, no-transform",
      // Nginx would otherwise hold frames back to fill its buffer.
      "x-accel-buffering": "no",
    },
  });
}

/**
 * Node's own WebSocket, which takes request headers. The browser's type, the one
 * TypeScript knows here, does not, hence `Reflect.construct`: the other way in is
 * the token in the URL, where every access log would keep it.
 */
function openSocket(accessToken: string): WebSocket {
  const url = `${apiBaseUrl().replace(/^http/u, "ws")}/v1/realtime`;
  const socket: unknown = Reflect.construct(WebSocket, [
    url,
    { headers: { authorization: `Bearer ${accessToken}` } },
  ]);
  if (!(socket instanceof WebSocket)) {
    throw new Error("The live channel could not be opened");
  }
  return socket;
}
