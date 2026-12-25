import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

import { GenericContainer, Wait } from "testcontainers";

/**
 * The real services the integration tests run against, started as disposable
 * containers when none is configured.
 *
 * `global-setup.ts` starts them ONCE per run and hands their addresses to every
 * test file through the environment. A container per file would start PostgreSQL
 * and apply every migration some sixty times.
 */

const COMPOSE_FILE = path.resolve(import.meta.dirname, "../../../infra/docker/docker-compose.yml");

/** An empty value counts as unset, so `S3_ENDPOINT= pnpm test` forces a container. */
export function env(name: string): string | undefined {
  const value = process.env[name];
  return value === undefined || value === "" ? undefined : value;
}

/**
 * The image a compose service runs, digest included.
 *
 * ⚠️ Read from the compose file, never repeated here. The tests and CI once
 * carried their own copy of the Postgres digest, it named the arm64 image, and
 * no x86 CI run could start it.
 */
function composeImage(service: string): string {
  const lines = readFileSync(COMPOSE_FILE, "utf8").split(/\r?\n/u);
  const start = lines.indexOf(`  ${service}:`);
  const image = lines
    .slice(start + 1)
    .find((line) => /^ {4}image: /u.test(line))
    ?.replace(/^ {4}image: /u, "")
    .trim();
  if (start === -1 || image === undefined) {
    throw new Error(`No image for service "${service}" in ${COMPOSE_FILE}`);
  }
  return image;
}

export interface StartedService<T> {
  readonly connection: T;
  stop(): Promise<void>;
}

export interface DatabaseUrls {
  readonly appUrl: string;
  readonly migratorUrl: string;
  readonly relayUrl: string;
}

export async function startPostgres(): Promise<StartedService<DatabaseUrls>> {
  const container = await new GenericContainer(composeImage("postgres"))
    .withEnvironment({
      POSTGRES_DB: "delivery_test",
      POSTGRES_USER: "postgres",
      POSTGRES_PASSWORD: "postgres",
    })
    .withBindMounts([
      {
        source: path.resolve(import.meta.dirname, "../../../infra/docker/initdb"),
        target: "/docker-entrypoint-initdb.d",
        mode: "ro",
      },
    ])
    .withExposedPorts(5432)
    // Twice: the image starts once to run the init scripts, then again for real.
    .withWaitStrategy(Wait.forLogMessage(/database system is ready to accept connections/, 2))
    .withStartupTimeout(180_000)
    .start();

  const at = `${container.getHost()}:${String(container.getMappedPort(5432))}/delivery_test`;
  return {
    connection: {
      appUrl: `postgresql://dp_app:app_dev_password@${at}`,
      migratorUrl: `postgresql://dp_migrator:migrator_dev_password@${at}`,
      relayUrl: `postgresql://dp_relay:relay_dev_password@${at}`,
    },
    stop: async () => {
      await container.stop();
    },
  };
}

export async function startValkey(): Promise<StartedService<{ readonly url: string }>> {
  const container = await new GenericContainer(composeImage("valkey"))
    .withExposedPorts(6379)
    .withWaitStrategy(Wait.forLogMessage(/Ready to accept connections/))
    .withStartupTimeout(60_000)
    .start();
  return {
    connection: {
      url: `redis://${container.getHost()}:${String(container.getMappedPort(6379))}`,
    },
    stop: async () => {
      await container.stop();
    },
  };
}

export interface StorageConnection {
  readonly endpoint: string;
  readonly region: string;
  readonly bucket: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
}

export async function startStorage(): Promise<StartedService<StorageConnection>> {
  // Generated per run: a fixed credential in a test file is what a secret
  // scanner is right to flag.
  const accessKeyId = `test${randomBytes(4).toString("hex")}`;
  const secretAccessKey = randomBytes(18).toString("hex");
  const bucket = "delivery-pod-test";
  const region = "us-east-1";
  const container = await new GenericContainer(composeImage("storage"))
    .withEntrypoint(["/bin/sh", "-c"])
    // A bucket is a directory under the store's root, as in the compose file.
    .withCommand([`mkdir -p /data/${bucket} && exec versitygw posix /data`])
    .withEnvironment({
      ROOT_ACCESS_KEY: accessKeyId,
      ROOT_SECRET_KEY: secretAccessKey,
      VGW_REGION: region,
      VGW_HEALTH: "/health",
    })
    .withExposedPorts(7070)
    .withWaitStrategy(Wait.forHttp("/health", 7070))
    .withStartupTimeout(60_000)
    .start();
  return {
    connection: {
      endpoint: `http://${container.getHost()}:${String(container.getMappedPort(7070))}`,
      region,
      bucket,
      accessKeyId,
      secretAccessKey,
    },
    stop: async () => {
      await container.stop();
    },
  };
}
