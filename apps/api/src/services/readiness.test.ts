import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { createReadinessController } from "../controllers/v0/readiness";
import { config } from "../config";
import {
  defaultReadinessChecks,
  runReadinessChecks,
  type ReadinessCheck,
  type ReadinessReport,
  usesFdbQueue,
} from "./readiness";

describe("runReadinessChecks", () => {
  it("reports ready when every dependency succeeds", async () => {
    const checks: Record<string, ReadinessCheck> = {
      redis: vi.fn().mockResolvedValue(undefined),
      queue: vi.fn().mockResolvedValue(undefined),
      rabbitmq: vi.fn().mockResolvedValue(undefined),
      playwright: vi.fn().mockResolvedValue(undefined),
    };
    const report = await runReadinessChecks(checks);

    expect(report.status).toBe("ready");
    expect(Object.values(report.checks).every(x => x.status === "ok")).toBe(
      true,
    );
  });

  it("reports not_ready without leaking connection details", async () => {
    const report = await runReadinessChecks({
      redis: vi.fn().mockResolvedValue(undefined),
      queue: vi
        .fn()
        .mockRejectedValue(
          new Error("postgresql://user:secret@database/internal"),
        ),
    });

    expect(report).toEqual({
      status: "not_ready",
      checks: {
        redis: { status: "ok" },
        queue: { status: "error" },
      },
    });
    expect(JSON.stringify(report)).not.toContain("secret");
  });
});

describe("defaultReadinessChecks", () => {
  const previousPlaywrightUrl = config.PLAYWRIGHT_MICROSERVICE_URL;

  afterAll(() => {
    config.PLAYWRIGHT_MICROSERVICE_URL = previousPlaywrightUrl;
    vi.unstubAllGlobals();
  });

  it("normalizes the configured Playwright scrape URL to its health endpoint", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetchMock);
    config.PLAYWRIGHT_MICROSERVICE_URL =
      "http://playwright:3000/scrape?token=secret";

    await defaultReadinessChecks().playwright();

    expect(new URL(fetchMock.mock.calls[0][0]).pathname).toBe("/health");
  });

  it("reports a missing Playwright configuration without exposing details", async () => {
    config.PLAYWRIGHT_MICROSERVICE_URL = undefined;

    const report = await runReadinessChecks({
      playwright: defaultReadinessChecks().playwright,
    });

    expect(report).toEqual({
      status: "not_ready",
      checks: { playwright: { status: "error" } },
    });
  });
});

describe("usesFdbQueue", () => {
  const previousBackend = config.NUQ_BACKEND;
  const previousClusterFile = config.FDB_CLUSTER_FILE;

  afterEach(() => {
    config.NUQ_BACKEND = previousBackend;
    config.FDB_CLUSTER_FILE = previousClusterFile;
  });

  it("uses FoundationDB only when the NuQ backend explicitly selects it", () => {
    config.FDB_CLUSTER_FILE = "/optional/foundationdb.cluster";
    config.NUQ_BACKEND = undefined;
    expect(usesFdbQueue()).toBe(false);

    config.NUQ_BACKEND = "fdb";
    expect(usesFdbQueue()).toBe(true);
  });
});

describe("createReadinessController", () => {
  const response = () => {
    const res = {
      status: vi.fn(),
      json: vi.fn(),
    };
    res.status.mockReturnValue(res);
    return res;
  };

  it("responds 200 for a ready report", async () => {
    const report: ReadinessReport = {
      status: "ready",
      checks: { redis: { status: "ok" } },
    };
    const res = response();

    await createReadinessController(async () => report)(
      null as never,
      res as never,
    );

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith(report);
  });

  it("responds 503 for a not_ready report", async () => {
    const report: ReadinessReport = {
      status: "not_ready",
      checks: { queue: { status: "error" } },
    };
    const res = response();

    await createReadinessController(async () => report)(
      null as never,
      res as never,
    );

    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.json).toHaveBeenCalledWith(report);
  });
});
