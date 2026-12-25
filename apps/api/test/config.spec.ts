import { describe, expect, it } from "vitest";

import { validateConfig } from "../src/shared/config/config.schema.js";
import { testSigningKey } from "./config.stub.js";

/** What the running services refuse to start with. */
describe("the configuration of a running service", () => {
  const url = (user: string): string => `postgresql://${user}:pw@db.internal:5432/delivery`;
  const valid: Readonly<Record<string, string>> = {
    API_BASE_URL: "https://api.example.tn",
    DATABASE_URL: url("dp_app"),
    RELAY_DATABASE_URL: url("dp_relay"),
    VALKEY_URL: "rediss://cache.internal:25061",
    S3_ENDPOINT: "https://fra1.digitaloceanspaces.com",
    S3_REGION: "fra1",
    S3_BUCKET: "media",
    S3_ACCESS_KEY_ID: "id",
    S3_SECRET_ACCESS_KEY: "secret",
    OSRM_URL: "http://osrm.internal:5000",
    JWT_SIGNING_KEY: testSigningKey(),
    TRACKING_TOKEN_SECRET: "t".repeat(32),
    FIELD_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
  };

  it("does not need the schema owner's password", () => {
    expect(validateConfig(valid).MIGRATION_DATABASE_URL).toBeUndefined();
  });

  it("is refused in production without the address recipients open", () => {
    const production = {
      ...valid,
      NODE_ENV: "production",
      CORS_ALLOWED_ORIGINS: "https://app.example.tn",
    };
    expect(() => validateConfig(production)).toThrow(/TRACKING_BASE_URL must be set/u);
    const complete = { ...production, TRACKING_BASE_URL: "https://suivi.example.tn" };
    expect(validateConfig(complete).TRACKING_BASE_URL).toBe("https://suivi.example.tn");
  });

  it("is refused when the service would sign in as the schema owner", () => {
    expect(() => validateConfig({ ...valid, DATABASE_URL: url("dp_migrator") })).toThrow(
      /DATABASE_URL must not sign in as dp_migrator/u,
    );
    expect(() =>
      validateConfig({ ...valid, MIGRATION_DATABASE_URL: valid["DATABASE_URL"] }),
    ).toThrow(/must differ/u);
  });
});
