import type { S3Settings } from "../src/shared/storage/index.js";
import { env } from "./test-services.js";

/**
 * A real S3-compatible store for integration tests: the configured one when
 * `S3_*` is set (locally, `pnpm dev:infra`), or the container `global-setup.ts`
 * started. Either way the real signing and size checks run, never a mock.
 */
export interface TestStorage {
  readonly settings: S3Settings;
  close(): Promise<void>;
}

export function createTestStorage(): Promise<TestStorage> {
  return Promise.resolve({
    settings: {
      endpoint: required("S3_ENDPOINT"),
      region: required("S3_REGION"),
      bucket: required("S3_BUCKET"),
      accessKeyId: required("S3_ACCESS_KEY_ID"),
      secretAccessKey: required("S3_SECRET_ACCESS_KEY"),
      forcePathStyle: env("S3_FORCE_PATH_STYLE") !== "false",
    },
    // Shared by the whole run; global-setup stops what it started.
    close: () => Promise.resolve(),
  });
}

function required(name: string): string {
  const value = env(name);
  if (value === undefined) {
    throw new Error(`${name} is not set: test/global-setup.ts did not run`);
  }
  return value;
}
