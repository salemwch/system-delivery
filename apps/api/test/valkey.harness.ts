import { Redis } from "ioredis";

import { env } from "./test-services.js";

/**
 * Integration-test Valkey harness.
 *
 * The outbox relay publishes to a real Valkey Stream, so its tests run against a
 * real Valkey — a mock cannot prove that `XADD`, `MAXLEN`, and stream ordering
 * behave as the relay relies on. The instance is the one TEST_VALKEY_URL /
 * VALKEY_URL names (local dev), or the container `global-setup.ts` started.
 */

export interface TestValkey {
  readonly client: Redis;
  readonly url: string;
  close(): Promise<void>;
}

export function createTestValkey(): Promise<TestValkey> {
  const url = env("TEST_VALKEY_URL") ?? env("VALKEY_URL");
  if (url === undefined) {
    throw new Error("No Valkey is configured: test/global-setup.ts did not run");
  }
  const client = new Redis(url, { maxRetriesPerRequest: 3 });
  return Promise.resolve({
    client,
    url,
    close: async () => {
      await client.quit();
    },
  });
}
