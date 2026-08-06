import { afterEach, describe, expect, it, vi } from "vitest";
import { config } from "../../../config";
import { idmux } from "../lib";

const originalConfig = {
  IDMUX_URL: config.IDMUX_URL,
  TEST_API_KEY: config.TEST_API_KEY,
  TEST_TEAM_ID: config.TEST_TEAM_ID,
  TEST_SUITE_SELF_HOSTED: config.TEST_SUITE_SELF_HOSTED,
  USE_DB_AUTHENTICATION: config.USE_DB_AUTHENTICATION,
};

afterEach(() => {
  config.IDMUX_URL = originalConfig.IDMUX_URL;
  config.TEST_API_KEY = originalConfig.TEST_API_KEY;
  config.TEST_TEAM_ID = originalConfig.TEST_TEAM_ID;
  config.TEST_SUITE_SELF_HOSTED = originalConfig.TEST_SUITE_SELF_HOSTED;
  config.USE_DB_AUTHENTICATION = originalConfig.USE_DB_AUTHENTICATION;
  vi.restoreAllMocks();
});

describe("idmux", () => {
  it("falls back to the configured test identity when self-hosted idmux is unreachable", async () => {
    config.IDMUX_URL = "https://idmux.invalid";
    config.TEST_API_KEY = "test-api-key";
    config.TEST_TEAM_ID = "test-team-id";
    config.TEST_SUITE_SELF_HOSTED = true;

    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(
      new TypeError("fetch failed"),
    );

    await expect(idmux({ name: "self-hosted-fallback" })).resolves.toEqual({
      apiKey: "test-api-key",
      teamId: "test-team-id",
    });
  });

  it("keeps production idmux failures strict", async () => {
    config.IDMUX_URL = "https://idmux.invalid";
    config.TEST_SUITE_SELF_HOSTED = undefined;

    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(
      new TypeError("fetch failed"),
    );

    await expect(idmux({ name: "production-strict" })).rejects.toThrow(
      "fetch failed",
    );
  });

  it("uses the stable self-host identity without explicit test credentials", async () => {
    config.IDMUX_URL = undefined;
    config.TEST_API_KEY = undefined;
    config.TEST_TEAM_ID = undefined;
    config.USE_DB_AUTHENTICATION = false;

    await expect(idmux({ name: "self-hosted-no-auth" })).resolves.toEqual({
      apiKey: "self-hosted",
      teamId: "bypass",
    });
  });

  it("rejects a test team ID without a test API key", async () => {
    config.IDMUX_URL = undefined;
    config.TEST_API_KEY = undefined;
    config.TEST_TEAM_ID = "test-team-id";
    config.USE_DB_AUTHENTICATION = false;

    await expect(idmux({ name: "missing-test-api-key" })).rejects.toThrow(
      "TEST_API_KEY must be set when TEST_TEAM_ID is set",
    );
  });

  it("rejects a test API key without a test team ID", async () => {
    config.IDMUX_URL = undefined;
    config.TEST_API_KEY = "test-api-key";
    config.TEST_TEAM_ID = undefined;
    config.USE_DB_AUTHENTICATION = false;

    await expect(idmux({ name: "missing-test-team-id" })).rejects.toThrow(
      "TEST_TEAM_ID must be set when TEST_API_KEY is set",
    );
  });

  it("requires explicit test credentials when DB authentication is enabled", async () => {
    config.IDMUX_URL = undefined;
    config.TEST_API_KEY = undefined;
    config.TEST_TEAM_ID = undefined;
    config.USE_DB_AUTHENTICATION = true;

    await expect(
      idmux({ name: "authenticated-missing-credentials" }),
    ).rejects.toThrow(
      "TEST_API_KEY and TEST_TEAM_ID must be set when DB authentication is enabled",
    );
  });
});
