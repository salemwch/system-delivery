import process from "node:process";

import { env, startPostgres, startStorage, startValkey } from "./test-services.js";

/**
 * Runs once before the whole suite (vitest `globalSetup`): every service the
 * tests need and the environment does not already provide is started here, and
 * stopped at the end.
 *
 * Locally `.env` points at the `pnpm dev:infra` stack, so nothing starts and the
 * run is immediate. In CI nothing is configured, so all three start, once.
 */
export async function setup(): Promise<() => Promise<void>> {
  const stops: (() => Promise<void>)[] = [];

  const database = async (): Promise<void> => {
    const configured =
      (env("TEST_DATABASE_URL") ?? env("DATABASE_URL")) !== undefined &&
      (env("TEST_MIGRATION_DATABASE_URL") ?? env("MIGRATION_DATABASE_URL")) !== undefined &&
      (env("TEST_RELAY_DATABASE_URL") ?? env("RELAY_DATABASE_URL")) !== undefined;
    if (configured) {
      return;
    }
    const started = await startPostgres();
    stops.push(() => started.stop());
    process.env["TEST_DATABASE_URL"] = started.connection.appUrl;
    process.env["TEST_MIGRATION_DATABASE_URL"] = started.connection.migratorUrl;
    process.env["TEST_RELAY_DATABASE_URL"] = started.connection.relayUrl;
  };

  const valkey = async (): Promise<void> => {
    if ((env("TEST_VALKEY_URL") ?? env("VALKEY_URL")) !== undefined) {
      return;
    }
    const started = await startValkey();
    stops.push(() => started.stop());
    process.env["TEST_VALKEY_URL"] = started.connection.url;
  };

  const storage = async (): Promise<void> => {
    const configured = [
      "S3_ENDPOINT",
      "S3_REGION",
      "S3_BUCKET",
      "S3_ACCESS_KEY_ID",
      "S3_SECRET_ACCESS_KEY",
    ].every((name) => env(name) !== undefined);
    if (configured) {
      return;
    }
    const started = await startStorage();
    stops.push(() => started.stop());
    process.env["S3_ENDPOINT"] = started.connection.endpoint;
    process.env["S3_REGION"] = started.connection.region;
    process.env["S3_BUCKET"] = started.connection.bucket;
    process.env["S3_ACCESS_KEY_ID"] = started.connection.accessKeyId;
    process.env["S3_SECRET_ACCESS_KEY"] = started.connection.secretAccessKey;
    process.env["S3_FORCE_PATH_STYLE"] = "true";
  };

  const stopAll = async (): Promise<void> => {
    await Promise.all(stops.map((stop) => stop()));
  };

  const results = await Promise.allSettled([database(), valkey(), storage()]);
  const failure = results.find((result) => result.status === "rejected");
  if (failure !== undefined) {
    await stopAll();
    throw failure.reason;
  }
  return stopAll;
}
