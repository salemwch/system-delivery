import { afterAll, describe, expect, it } from "vitest";

import { createFastifyAdapter } from "../src/shared/http/index.js";

describe("the address a request is recorded under", () => {
  const server = createFastifyAdapter().getInstance();
  server.get("/ip", (request) => ({ ip: request.ip }));

  afterAll(() => server.close());

  async function seenAs(from: string, forwarded?: string): Promise<unknown> {
    const response = await server.inject({
      method: "GET",
      url: "/ip",
      remoteAddress: from,
      ...(forwarded === undefined ? {} : { headers: { "x-forwarded-for": forwarded } }),
    });
    return response.json<{ ip: string }>().ip;
  }

  it("is the visitor's, through our own proxies", async () => {
    expect(await seenAs("172.18.0.4", "197.0.0.9, 10.20.0.2")).toBe("197.0.0.9");
  });

  it("is never one the visitor made up", async () => {
    expect(await seenAs("172.18.0.4", "8.8.8.8, 197.0.0.9, 10.20.0.2")).toBe("197.0.0.9");
    expect(await seenAs("197.0.0.9", "8.8.8.8")).toBe("197.0.0.9");
  });
});
