import type { RedisOptions } from "ioredis";
import type { ClientConfig } from "pg";
import { describe, expect, it, vi } from "vitest";
import { createReadinessController } from "../controllers/v0/readiness";
import {
  defaultReadinessChecks,
  runReadinessChecks,
  type ReadinessCheck,
  type ReadinessReport,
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
  it("disconnects every dedicated Redis client when repeated pings time out", async () => {
    vi.useFakeTimers();
    try {
      const clients = Array.from({ length: 3 }, () => ({
        connect: vi.fn().mockResolvedValue(undefined),
        ping: vi.fn(() => new Promise<never>(() => undefined)),
        disconnect: vi.fn(),
        on: vi.fn(),
      }));
      const createRedisClient = vi.fn(
        (_url: string, _options: RedisOptions) => clients.shift()!,
      );
      const checks = defaultReadinessChecks({
        timeoutMs: 10,
        configuration: { REDIS_URL: "redis://private" },
        createRedisClient,
      });

      const reportsPromise = Promise.all(
        Array.from({ length: 3 }, () =>
          runReadinessChecks({ redis: checks.redis }),
        ),
      );
      await vi.advanceTimersByTimeAsync(10);
      const reports = await reportsPromise;

      expect(reports.every(report => report.status === "not_ready")).toBe(true);
      expect(createRedisClient).toHaveBeenCalledTimes(3);
      for (const client of createRedisClient.mock.results.map(x => x.value)) {
        expect(client.disconnect).toHaveBeenCalledOnce();
      }
      const options = createRedisClient.mock.calls[0][1];
      expect(options).toMatchObject({
        connectTimeout: 10,
        commandTimeout: 10,
        enableOfflineQueue: false,
        lazyConnect: true,
        maxRetriesPerRequest: 0,
      });
      expect(options.retryStrategy!(1)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("ends the PostgreSQL client when its readiness query fails", async () => {
    const client = {
      connect: vi.fn().mockResolvedValue(undefined),
      query: vi.fn().mockRejectedValue(new Error("query failed")),
      end: vi.fn().mockResolvedValue(undefined),
    };
    const createPostgresClient = vi.fn((_options: ClientConfig) => client);

    const report = await runReadinessChecks({
      queue: defaultReadinessChecks({
        timeoutMs: 20,
        configuration: {
          NUQ_BACKEND: "pg",
          NUQ_DATABASE_URL: "postgresql://private",
        },
        createPostgresClient,
      }).queue,
    });

    expect(report.status).toBe("not_ready");
    expect(client.connect).toHaveBeenCalledOnce();
    expect(client.query).toHaveBeenCalledWith("SELECT 1");
    expect(client.end).toHaveBeenCalledOnce();
    expect(createPostgresClient.mock.calls[0][0]).toMatchObject({
      connectionTimeoutMillis: 20,
      query_timeout: 20,
    });
  });

  it("fails an FDB queue without a cluster file before calling FDB", async () => {
    const fdbHealthCheck = vi.fn().mockResolvedValue(true);

    const report = await runReadinessChecks({
      queue: defaultReadinessChecks({
        timeoutMs: 20,
        configuration: { NUQ_BACKEND: "fdb" },
        fdbHealthCheck,
      }).queue,
    });

    expect(report).toEqual({
      status: "not_ready",
      checks: { queue: { status: "error" } },
    });
    expect(fdbHealthCheck).not.toHaveBeenCalled();
  });

  it("checks an explicitly configured FDB queue with the readiness timeout", async () => {
    const fdbHealthCheck = vi.fn().mockResolvedValue(true);

    const report = await runReadinessChecks({
      queue: defaultReadinessChecks({
        timeoutMs: 20,
        configuration: {
          NUQ_BACKEND: "fdb",
          FDB_CLUSTER_FILE: "/etc/foundationdb/fdb.cluster",
        },
        fdbHealthCheck,
      }).queue,
    });

    expect(report.status).toBe("ready");
    expect(fdbHealthCheck).toHaveBeenCalledWith(20);
  });

  it("force destroys RabbitMQ when graceful close does not settle", async () => {
    vi.useFakeTimers();
    try {
      let rejectClose!: (error: Error) => void;
      const close = vi.fn(
        () =>
          new Promise<void>((_resolve, reject) => {
            rejectClose = reject;
          }),
      );
      const destroy = vi.fn();
      const connection = { close, connection: { stream: { destroy } } };
      const connectRabbitmq = vi.fn().mockResolvedValue(connection);
      const reportPromise = runReadinessChecks({
        rabbitmq: defaultReadinessChecks({
          timeoutMs: 100,
          rabbitCloseGraceMs: 10,
          configuration: { NUQ_RABBITMQ_URL: "amqp://private" },
          connectRabbitmq,
        }).rabbitmq,
      });

      await vi.advanceTimersByTimeAsync(10);
      const report = await reportPromise;

      expect(report.status).toBe("ready");
      expect(close).toHaveBeenCalledOnce();
      expect(destroy).toHaveBeenCalledOnce();
      expect(connectRabbitmq).toHaveBeenCalledWith("amqp://private", {
        timeout: 100,
      });

      rejectClose(new Error("late CloseOk failure"));
      await Promise.resolve();
    } finally {
      vi.useRealTimers();
    }
  });

  it("normalizes the complete Playwright health URL and supplies a bounded signal", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    const signal = new AbortController().signal;
    const createAbortSignal = vi.fn(() => signal);

    const report = await runReadinessChecks({
      playwright: defaultReadinessChecks({
        timeoutMs: 20,
        configuration: {
          PLAYWRIGHT_MICROSERVICE_URL:
            "http://playwright:3000/scrape?token=secret#fragment",
        },
        fetch: fetchMock,
        createAbortSignal,
      }).playwright,
    });

    expect(report.status).toBe("ready");
    expect(new URL(fetchMock.mock.calls[0][0]).toString()).toBe(
      "http://playwright:3000/health",
    );
    expect(fetchMock.mock.calls[0][1]).toEqual({ signal });
    expect(createAbortSignal).toHaveBeenCalledWith(20);
  });

  it("reports a missing Playwright configuration without exposing details", async () => {
    const report = await runReadinessChecks({
      playwright: defaultReadinessChecks({
        configuration: {},
      }).playwright,
    });

    expect(report).toEqual({
      status: "not_ready",
      checks: { playwright: { status: "error" } },
    });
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
