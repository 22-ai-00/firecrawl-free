import amqp from "amqplib";
import IORedis, { type RedisOptions } from "ioredis";
import { Client, type ClientConfig } from "pg";
import { config } from "../config";
import { nuqFdbHealthCheck } from "./worker/nuq-fdb/client";

const READINESS_TIMEOUT_MS = 2_000;
const RABBIT_CLOSE_GRACE_MS = 100;

export type ReadinessCheck = () => Promise<void>;

export type ReadinessReport = {
  status: "ready" | "not_ready";
  checks: Record<string, { status: "ok" | "error" }>;
};

type ReadinessConfiguration = Partial<
  Pick<
    typeof config,
    | "REDIS_URL"
    | "NUQ_BACKEND"
    | "NUQ_DATABASE_URL"
    | "FDB_CLUSTER_FILE"
    | "NUQ_RABBITMQ_URL"
    | "PLAYWRIGHT_MICROSERVICE_URL"
  >
>;

type RedisReadinessClient = Pick<IORedis, "connect" | "ping" | "disconnect"> & {
  on?: (event: "error", listener: (error: Error) => void) => unknown;
};

type PostgresReadinessClient = Pick<Client, "connect" | "query" | "end">;
type RabbitmqReadinessConnection = Pick<amqp.ChannelModel, "close">;

type ReadinessOptions = {
  timeoutMs?: number;
  rabbitCloseGraceMs?: number;
  configuration?: ReadinessConfiguration;
  createRedisClient?: (
    url: string,
    options: RedisOptions,
  ) => RedisReadinessClient;
  createPostgresClient?: (options: ClientConfig) => PostgresReadinessClient;
  connectRabbitmq?: (
    url: string,
    socketOptions: { timeout: number },
  ) => Promise<RabbitmqReadinessConnection>;
  forceCloseRabbitmq?: (connection: RabbitmqReadinessConnection) => void;
  fdbHealthCheck?: (timeoutMs: number) => Promise<boolean>;
  fetch?: typeof fetch;
  createAbortSignal?: (timeoutMs: number) => AbortSignal;
};

function withTimeout<T>(promise: Promise<T>, timeoutMs: number) {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("Readiness check timed out")),
      timeoutMs,
    );
    promise.then(
      value => {
        clearTimeout(timer);
        resolve(value);
      },
      error => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function forceCloseRabbitmqConnection(
  connection: RabbitmqReadinessConnection,
): void {
  const internalConnection = connection as RabbitmqReadinessConnection & {
    connection?: { stream?: { destroy: () => void } };
  };
  internalConnection.connection?.stream?.destroy();
}

async function closeRabbitmqConnection(
  connection: RabbitmqReadinessConnection,
  graceMs: number,
  forceClose: (connection: RabbitmqReadinessConnection) => void,
): Promise<void> {
  const closePromise = Promise.resolve().then(() => connection.close());
  try {
    await withTimeout(closePromise, graceMs);
  } catch {
    try {
      forceClose(connection);
    } catch {
      // Cleanup failures must not leak probe details or leave a rejected check.
    }
  }
}

async function checkRedis(
  configuration: ReadinessConfiguration,
  timeoutMs: number,
  createClient: (url: string, options: RedisOptions) => RedisReadinessClient,
): Promise<void> {
  if (!configuration.REDIS_URL) {
    throw new Error("Redis is not configured");
  }

  const client = createClient(configuration.REDIS_URL, {
    connectTimeout: timeoutMs,
    commandTimeout: timeoutMs,
    disconnectTimeout: timeoutMs,
    enableOfflineQueue: false,
    lazyConnect: true,
    maxRetriesPerRequest: 0,
    retryStrategy: () => null,
  });
  client.on?.("error", () => undefined);

  try {
    await withTimeout(
      (async () => {
        await client.connect();
        await client.ping();
      })(),
      timeoutMs,
    );
  } finally {
    client.disconnect();
  }
}

async function checkQueue(
  configuration: ReadinessConfiguration,
  timeoutMs: number,
  createPostgresClient: (options: ClientConfig) => PostgresReadinessClient,
  fdbHealthCheck: (timeoutMs: number) => Promise<boolean>,
): Promise<void> {
  if (configuration.NUQ_BACKEND === "fdb") {
    if (!configuration.FDB_CLUSTER_FILE) {
      throw new Error("FoundationDB is not configured");
    }
    if (!(await fdbHealthCheck(timeoutMs))) {
      throw new Error("FoundationDB is unavailable");
    }
    return;
  }

  if (!configuration.NUQ_DATABASE_URL) {
    throw new Error("NuQ PostgreSQL is not configured");
  }

  const client = createPostgresClient({
    connectionString: configuration.NUQ_DATABASE_URL,
    application_name: "readiness",
    connectionTimeoutMillis: timeoutMs,
    query_timeout: timeoutMs,
  });
  try {
    await client.connect();
    await client.query("SELECT 1");
  } finally {
    await client.end().catch(() => undefined);
  }
}

async function checkRabbitmq(
  configuration: ReadinessConfiguration,
  timeoutMs: number,
  closeGraceMs: number,
  connect: (
    url: string,
    socketOptions: { timeout: number },
  ) => Promise<RabbitmqReadinessConnection>,
  forceClose: (connection: RabbitmqReadinessConnection) => void,
): Promise<void> {
  if (!configuration.NUQ_RABBITMQ_URL) {
    throw new Error("RabbitMQ is not configured");
  }

  let connection: RabbitmqReadinessConnection | undefined;
  const connectPromise = connect(configuration.NUQ_RABBITMQ_URL, {
    timeout: timeoutMs,
  });
  try {
    connection = await withTimeout(connectPromise, timeoutMs);
  } catch (error) {
    connectPromise.then(
      lateConnection =>
        closeRabbitmqConnection(lateConnection, closeGraceMs, forceClose),
      () => undefined,
    );
    throw error;
  } finally {
    if (connection) {
      await closeRabbitmqConnection(connection, closeGraceMs, forceClose);
    }
  }
}

async function checkPlaywright(
  configuration: ReadinessConfiguration,
  timeoutMs: number,
  fetchImpl: typeof fetch,
  createAbortSignal: (timeoutMs: number) => AbortSignal,
): Promise<void> {
  if (!configuration.PLAYWRIGHT_MICROSERVICE_URL) {
    throw new Error("Playwright is not configured");
  }

  const healthUrl = new URL(configuration.PLAYWRIGHT_MICROSERVICE_URL);
  healthUrl.pathname = "/health";
  healthUrl.search = "";
  healthUrl.hash = "";

  const response = await fetchImpl(healthUrl, {
    signal: createAbortSignal(timeoutMs),
  });
  if (!response.ok) {
    throw new Error("Playwright health check failed");
  }
}

function bounded(check: ReadinessCheck, timeoutMs: number): ReadinessCheck {
  return () => withTimeout(check(), timeoutMs);
}

export function defaultReadinessChecks(
  options: ReadinessOptions = {},
): Record<string, ReadinessCheck> {
  const timeoutMs = options.timeoutMs ?? READINESS_TIMEOUT_MS;
  const closeGraceMs = options.rabbitCloseGraceMs ?? RABBIT_CLOSE_GRACE_MS;
  const configuration = options.configuration ?? config;
  const createRedisClient =
    options.createRedisClient ??
    ((url: string, redisOptions: RedisOptions) =>
      new IORedis(url, redisOptions));
  const createPostgresClient =
    options.createPostgresClient ??
    ((clientConfig: ClientConfig) => new Client(clientConfig));
  const connectRabbitmq = options.connectRabbitmq ?? amqp.connect;
  const forceCloseRabbitmq =
    options.forceCloseRabbitmq ?? forceCloseRabbitmqConnection;
  const fdbHealthCheck = options.fdbHealthCheck ?? nuqFdbHealthCheck;
  const fetchImpl = options.fetch ?? fetch;
  const createAbortSignal =
    options.createAbortSignal ?? (ms => AbortSignal.timeout(ms));

  const checks: Record<string, ReadinessCheck> = {
    redis: bounded(
      () => checkRedis(configuration, timeoutMs, createRedisClient),
      timeoutMs,
    ),
    queue: bounded(
      () =>
        checkQueue(
          configuration,
          timeoutMs,
          createPostgresClient,
          fdbHealthCheck,
        ),
      timeoutMs,
    ),
    playwright: bounded(
      () =>
        checkPlaywright(configuration, timeoutMs, fetchImpl, createAbortSignal),
      timeoutMs,
    ),
  };

  // Only include the RabbitMQ check when it is actually configured. When
  // NUQ_RABBITMQ_URL is unset (the default free stack), NUQ falls back to
  // Postgres LISTEN/NOTIFY + polling, so RabbitMQ is intentionally absent
  // and should not drag readiness into "not_ready".
  if (configuration.NUQ_RABBITMQ_URL) {
    checks.rabbitmq = bounded(
      () =>
        checkRabbitmq(
          configuration,
          timeoutMs,
          closeGraceMs,
          connectRabbitmq,
          forceCloseRabbitmq,
        ),
      timeoutMs,
    );
  }

  return checks;
}

export async function runReadinessChecks(
  checks: Record<string, ReadinessCheck>,
): Promise<ReadinessReport> {
  const entries = await Promise.all(
    Object.entries(checks).map(async ([name, check]) => {
      try {
        await check();
        return [name, { status: "ok" as const }] as const;
      } catch {
        return [name, { status: "error" as const }] as const;
      }
    }),
  );
  const result: ReadinessReport["checks"] = Object.fromEntries(entries);

  return {
    status: Object.values(result).every(x => x.status === "ok")
      ? "ready"
      : "not_ready",
    checks: result,
  };
}
