import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "../../../../..");

function loadCompose(profiles: string[] = []) {
  const result = spawnSync(
    "docker",
    [
      "compose",
      ...profiles.flatMap(profile => ["--profile", profile]),
      "config",
      "--format",
      "json",
    ],
    {
      cwd: root,
      encoding: "utf8",
      env: {
        PATH: process.env.PATH ?? "",
        COMPOSE_DISABLE_ENV_FILE: "true",
      },
    },
  );

  expect(result.status, result.stderr).toBe(0);
  expect(result.stderr).not.toMatch(/variable .* (is )?not set/i);
  return JSON.parse(result.stdout);
}

describe("self-host compose contract", () => {
  it("provides a zero-key local environment template", () => {
    const example = readFileSync(resolve(root, ".env.example"), "utf8");

    expect(example).toContain("PORT=3002");
    expect(example).toContain("USE_DB_AUTHENTICATION=false");
    expect(example).toContain("BULL_AUTH_KEY=local-only-change-me");
    expect(example).toContain("POSTGRES_USER=firecrawl");
    expect(example).toContain("POSTGRES_PASSWORD=firecrawl-local-password");
    expect(example).toContain("POSTGRES_DB=postgres");
    expect(example).toContain(
      "# OLLAMA_BASE_URL=http://host.docker.internal:11434/api",
    );
    expect(example).not.toMatch(/(?:sk-|eyJ)[A-Za-z0-9_-]{20,}/);
  });

  it("starts only the PostgreSQL queue backend by default", () => {
    const config = loadCompose();

    expect(Object.keys(config.services).sort()).toEqual([
      "api",
      "nuq-postgres",
      "playwright-service",
      "redis",
    ]);
    expect(config.services.foundationdb).toBeUndefined();
    expect(config.services["foundationdb-init"]).toBeUndefined();
    expect(config.services.rabbitmq).toBeUndefined();
    expect(config.services.api.depends_on).toMatchObject({
      redis: { condition: "service_healthy" },
      "playwright-service": { condition: "service_healthy" },
      "nuq-postgres": { condition: "service_healthy" },
    });
    // RabbitMQ is opt-in: NUQ falls back to Postgres LISTEN/NOTIFY + polling
    expect(config.services.api.environment.NUQ_RABBITMQ_URL).toBeUndefined();
  });

  it("retains local state and exposes health contracts", () => {
    const config = loadCompose();

    expect(config.volumes["redis-data"]).toBeDefined();
    expect(config.volumes["nuq-postgres-data"]).toBeDefined();
    expect(config.services.redis.volumes).toContainEqual(
      expect.objectContaining({
        type: "volume",
        source: "redis-data",
        target: "/data",
      }),
    );
    expect(config.services["nuq-postgres"].volumes).toContainEqual(
      expect.objectContaining({
        type: "volume",
        source: "nuq-postgres-data",
        target: "/var/lib/postgresql/data",
      }),
    );
    expect(config.services.api.healthcheck.test.join(" ")).toContain(
      "/v0/health/readiness",
    );
    expect(config.services.api.healthcheck.test.join(" ")).toContain(
      "$${PORT}",
    );
    expect(config.services.redis.healthcheck.test).toEqual([
      "CMD",
      "redis-cli",
      "ping",
    ]);
    expect(config.services["nuq-postgres"].healthcheck.test).toEqual([
      "CMD-SHELL",
      "pg_isready -U $$POSTGRES_USER -d $$POSTGRES_DB",
    ]);
    expect(config.services["playwright-service"].healthcheck.test).toEqual([
      "CMD",
      "node",
      "-e",
      "fetch('http://localhost:3000/health').then(response => process.exit(response.ok ? 0 : 1)).catch(() => process.exit(1))",
    ]);
  });

  it("keeps FoundationDB available behind an explicit profile", () => {
    const config = loadCompose(["fdb"]);

    expect(config.services.foundationdb).toBeDefined();
    expect(config.services["foundationdb-init"]).toBeDefined();
  });
});
