import amqp from "amqplib";
import { Client } from "pg";
import { config } from "../config";
import { nuqRedis } from "./worker/redis";
import { nuqFdbHealthCheck } from "./worker/nuq-fdb/client";

const READINESS_TIMEOUT_MS = 2_000;

export type ReadinessCheck = () => Promise<void>;

export type ReadinessReport = {
  status: "ready" | "not_ready";
  checks: Record<string, { status: "ok" | "error" }>;
};

function withTimeout<T>(promise: Promise<T>, timeoutMs = READINESS_TIMEOUT_MS) {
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

async function checkRedis(): Promise<void> {
  if (!config.REDIS_URL) {
    throw new Error("Redis is not configured");
  }
  await nuqRedis.ping();
}

async function checkQueue(): Promise<void> {
  if (usesFdbQueue()) {
    if (!(await nuqFdbHealthCheck(READINESS_TIMEOUT_MS))) {
      throw new Error("FoundationDB is unavailable");
    }
    return;
  }

  if (!config.NUQ_DATABASE_URL) {
    throw new Error("NuQ PostgreSQL is not configured");
  }

  const client = new Client({
    connectionString: config.NUQ_DATABASE_URL,
    application_name: "readiness",
    connectionTimeoutMillis: READINESS_TIMEOUT_MS,
    query_timeout: READINESS_TIMEOUT_MS,
  });
  try {
    await client.connect();
    await client.query("SELECT 1");
  } finally {
    await client.end().catch(() => undefined);
  }
}

async function checkRabbitmq(): Promise<void> {
  if (!config.NUQ_RABBITMQ_URL) {
    throw new Error("RabbitMQ is not configured");
  }

  let connection: amqp.ChannelModel | undefined;
  try {
    connection = await amqp.connect(config.NUQ_RABBITMQ_URL, {
      timeout: READINESS_TIMEOUT_MS,
    });
  } finally {
    await connection?.close().catch(() => undefined);
  }
}

async function checkPlaywright(): Promise<void> {
  if (!config.PLAYWRIGHT_MICROSERVICE_URL) {
    throw new Error("Playwright is not configured");
  }

  const healthUrl = new URL(config.PLAYWRIGHT_MICROSERVICE_URL);
  healthUrl.pathname = "/health";
  healthUrl.search = "";
  healthUrl.hash = "";

  const response = await fetch(healthUrl, {
    signal: AbortSignal.timeout(READINESS_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error("Playwright health check failed");
  }
}

function bounded(check: ReadinessCheck): ReadinessCheck {
  return () => withTimeout(check());
}

export function usesFdbQueue(): boolean {
  return config.NUQ_BACKEND === "fdb";
}

export function defaultReadinessChecks(): Record<string, ReadinessCheck> {
  return {
    redis: bounded(checkRedis),
    queue: bounded(checkQueue),
    rabbitmq: bounded(checkRabbitmq),
    playwright: bounded(checkPlaywright),
  };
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
