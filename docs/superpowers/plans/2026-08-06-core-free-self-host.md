# Core Free Self-Host Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the existing legal AGPL self-host path into a reliable, zero-Firecrawl-key local product with one-command Docker startup, an in-process web playground, truthful capability discovery, and repeatable smoke tests.

**Architecture:** Keep the existing `USE_DB_AUTHENTICATION=false` boundary: it already supplies a local principal, makes cloud billing a no-op, and bypasses hosted plan limits. Harden the default PostgreSQL-backed Compose topology, expose dependency-aware readiness and a self-host-only capability contract, then serve a dependency-free single-file playground from the API process. Do not remove or weaken hosted OAuth, API-key, tenant, billing, or enterprise-security checks.

**Tech Stack:** TypeScript 6/7, Express 5, Vitest + Supertest snips, Docker Compose, PostgreSQL, Redis, RabbitMQ, Playwright, plain HTML/CSS/JavaScript, JS SDK, Python SDK.

## Global Constraints

- The default local mode must require no Firecrawl Cloud API key and no Autumn, Supabase, Stripe, OAuth, or MCP hosted secret.
- Do not bypass or delete hosted authentication, OAuth introspection, MCP HMAC, tenant checks, billing, IP restrictions, API-key restrictions, or enterprise feature gates.
- Core Free guarantees `scrape`, `crawl`, `batch scrape`, sitemap-backed `map`, DuckDuckGo/SearXNG-backed `search`, and local `parse`; it does not claim Fire-engine, hosted proxy/IP-pool, browser/interact, agent/research, or cloud-index parity.
- All scrape snips must use `scrapeTimeout` from `apps/api/src/__tests__/snips/lib.ts`.
- Self-host tests that depend on local networking must be gated by `TEST_SUITE_SELF_HOSTED`, disabled DB authentication, and `ALLOW_LOCAL_WEBHOOKS`.
- The unauthenticated self-host mode is for trusted networks; documentation must warn against exposing it directly to the public Internet.
- Preserve AGPL-3.0 notices and document the network-source-disclosure obligation for modified hosted deployments.
- FoundationDB remains experimental and must not start in the default PostgreSQL profile.
- AI remains optional; Ollama is documented as an opt-in local provider and no model download becomes a core startup dependency.

---

### Task 1: Lock the zero-key self-host onboarding contract

**Files:**
- Create: `apps/api/src/__tests__/snips/v2/self-host-onboarding.test.ts`
- Modify: `apps/api/src/__tests__/snips/lib.ts`
- Modify: `apps/api/src/__tests__/snips/v2/idmux.test.ts`
- Modify: `apps/api/package.json`

**Interfaces:**
- Consumes: `TEST_API_URL`, `TEST_SELF_HOST`, `scrapeTimeout`, and `config.USE_DB_AUTHENTICATION`.
- Produces: `fallbackIdentity(): { apiKey: string; teamId: string }` that returns `{ apiKey: "self-hosted", teamId: "bypass" }` only when DB authentication is disabled and explicit test credentials are absent; script `test:snips:self-host`.

- [ ] **Step 1: Write the failing onboarding snip**

Create a local HTTP fixture and assert liveness, an anonymous successful scrape, and an anonymous validation failure. Dependency-aware readiness is added in Task 2:

```ts
import http from "node:http";
import type { AddressInfo } from "node:net";
import request from "supertest";
import { config } from "../../../config";
import {
  describeIf,
  scrapeTimeout,
  TEST_API_URL,
  TEST_SELF_HOST,
} from "../lib";

let target: http.Server;
let targetUrl = "";

beforeAll(async () => {
  target = http.createServer((_req, res) => {
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.end("<main><h1>Firecrawl self-host smoke</h1></main>");
  });
  await new Promise<void>(resolve => target.listen(0, "127.0.0.1", resolve));
  const address = target.address() as AddressInfo;
  targetUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) =>
    target.close(error => (error ? reject(error) : resolve())),
  );
});

describeIf(
  TEST_SELF_HOST &&
    config.USE_DB_AUTHENTICATION !== true &&
    config.ALLOW_LOCAL_WEBHOOKS === true,
)("Self-host onboarding contract", () => {
  it("reports liveness without authentication", async () => {
    const response = await request(TEST_API_URL).get("/v0/health/liveness");
    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({ status: "ok" });
  });

  it(
    "scrapes without an Authorization header",
    async () => {
      const response = await request(TEST_API_URL)
        .post("/v2/scrape")
        .send({ url: targetUrl, formats: ["markdown"] });
      expect(response.statusCode).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.data.markdown).toContain("Firecrawl self-host smoke");
    },
    scrapeTimeout,
  );

  it("returns validation feedback instead of 401 for a bad request", async () => {
    const response = await request(TEST_API_URL).post("/v2/scrape").send({});
    expect(response.statusCode).toBe(400);
    expect(response.body.success).toBe(false);
    expect(response.body.code).toBe("BAD_REQUEST");
  });
});
```

- [ ] **Step 2: Run the snip and verify the contract is not yet complete**

Run:

```bash
cd apps/api
TEST_SUITE_SELF_HOSTED=true ALLOW_LOCAL_WEBHOOKS=true USE_DB_AUTHENTICATION=false pnpm harness pnpm test:snips:self-host
```

Expected before implementation: FAIL because the script and onboarding snip do not exist.

- [ ] **Step 3: Make idmux self-host-aware and add focused tests**

Change `fallbackIdentity()` so explicit `TEST_API_KEY`/`TEST_TEAM_ID` wins, unauthenticated self-host mode gets the stable local identity, and authenticated mode still throws:

```ts
function fallbackIdentity(): Identity {
  if (config.TEST_API_KEY && config.TEST_TEAM_ID) {
    return { apiKey: config.TEST_API_KEY, teamId: config.TEST_TEAM_ID };
  }
  if (config.USE_DB_AUTHENTICATION !== true) {
    return { apiKey: "self-hosted", teamId: "bypass" };
  }
  throw new Error(
    "TEST_API_KEY and TEST_TEAM_ID must be set when DB authentication is enabled",
  );
}
```

Extend `idmux.test.ts` to cover both the self-host result and the authenticated failure. Add this package script:

```json
"test:snips:self-host": "vitest run src/__tests__/snips/v2/self-host-onboarding.test.ts src/__tests__/snips/v2/idmux.test.ts"
```

- [ ] **Step 4: Run the focused idmux test**

Run:

```bash
cd apps/api
pnpm exec vitest run src/__tests__/snips/v2/idmux.test.ts
```

Expected: PASS for explicit credentials, unauthenticated self-host fallback, and authenticated missing-credential rejection.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/__tests__/snips/v2/self-host-onboarding.test.ts apps/api/src/__tests__/snips/lib.ts apps/api/src/__tests__/snips/v2/idmux.test.ts apps/api/package.json
git commit -m "test(self-host): lock zero-key onboarding contract"
```

### Task 2: Make readiness reflect real local dependencies

**Files:**
- Create: `apps/api/src/services/readiness.ts`
- Create: `apps/api/src/services/readiness.test.ts`
- Modify: `apps/api/src/controllers/v0/readiness.ts`
- Modify: `apps/api/src/__tests__/snips/v2/self-host-onboarding.test.ts`

**Interfaces:**
- Produces: `ReadinessCheck`, `ReadinessReport`, `runReadinessChecks(checks)`, `defaultReadinessChecks()`, and `createReadinessController(runChecks?)`.
- Consumes: queue Redis `ping`, `NUQ_DATABASE_URL` or FDB cluster-file configuration, `NUQ_RABBITMQ_URL`, and `PLAYWRIGHT_MICROSERVICE_URL`.

- [ ] **Step 1: Write failing unit tests for all-ready and dependency-failure states**

```ts
import { describe, expect, it, vi } from "vitest";
import { runReadinessChecks } from "./readiness";

describe("runReadinessChecks", () => {
  it("reports ready when every dependency succeeds", async () => {
    const report = await runReadinessChecks({
      redis: vi.fn().mockResolvedValue(undefined),
      queue: vi.fn().mockResolvedValue(undefined),
      rabbitmq: vi.fn().mockResolvedValue(undefined),
      playwright: vi.fn().mockResolvedValue(undefined),
    });
    expect(report.status).toBe("ready");
    expect(Object.values(report.checks).every(x => x.status === "ok")).toBe(true);
  });

  it("reports not_ready without leaking connection details", async () => {
    const report = await runReadinessChecks({
      redis: vi.fn().mockResolvedValue(undefined),
      queue: vi.fn().mockRejectedValue(
        new Error("postgresql://user:secret@database/internal"),
      ),
    });
    expect(report.status).toBe("not_ready");
    expect(report.checks.queue).toEqual({ status: "error" });
  });
});
```

- [ ] **Step 2: Run the unit test to verify it fails**

Run:

```bash
cd apps/api
pnpm exec vitest run src/services/readiness.test.ts
```

Expected: FAIL because `readiness.ts` does not exist.

- [ ] **Step 3: Implement bounded, redacted dependency checks**

Implement this public contract in `readiness.ts`:

```ts
export type ReadinessCheck = () => Promise<void>;
export type ReadinessReport = {
  status: "ready" | "not_ready";
  checks: Record<string, { status: "ok" | "error" }>;
};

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
  const result = Object.fromEntries(entries);
  return {
    status: Object.values(result).every(x => x.status === "ok")
      ? "ready"
      : "not_ready",
    checks: result,
  };
}
```

Default checks must use a 2-second bound, close short-lived PostgreSQL and RabbitMQ connections in `finally`, call Playwright `/health`, and never include URLs, credentials, or exception messages in the response.

- [ ] **Step 4: Wire the controller status code**

```ts
export function createReadinessController(
  runChecks = () => runReadinessChecks(defaultReadinessChecks()),
) {
  return async (_req: Request, res: Response) => {
    const report = await runChecks();
    return res.status(report.status === "ready" ? 200 : 503).json(report);
  };
}

export const readinessController = createReadinessController();
```

- [ ] **Step 5: Extend the onboarding snip with the readiness contract**

Add an unauthenticated `GET /v0/health/readiness` assertion for HTTP 200, top-level `status: "ready"`, and `ok` status for Redis, queue, RabbitMQ, and Playwright.

- [ ] **Step 6: Run focused tests**

Run:

```bash
cd apps/api
pnpm exec vitest run src/services/readiness.test.ts
```

Expected: the unit test PASS. The onboarding snip is exercised with the running harness in Task 4 and integrated verification.

- [ ] **Step 7: Commit**

```bash
git add apps/api/src/services/readiness.ts apps/api/src/services/readiness.test.ts apps/api/src/controllers/v0/readiness.ts apps/api/src/__tests__/snips/v2/self-host-onboarding.test.ts
git commit -m "feat(self-host): add dependency-aware readiness"
```

### Task 3: Harden the default Docker Compose topology

**Files:**
- Create: `.env.example`
- Create: `apps/api/src/__tests__/self-host/compose.test.ts`
- Modify: `docker-compose.yaml`

**Interfaces:**
- Produces: default services `api`, `playwright-service`, `redis`, `rabbitmq`, and `nuq-postgres`; optional profile `fdb`; named volumes `redis-data` and `nuq-postgres-data`; API health based on `/v0/health/readiness`.
- Consumes: the readiness endpoint from Task 2.

- [ ] **Step 1: Write a failing Compose contract test**

Use Docker Compose itself as the parser:

```ts
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "../../../../..");

function loadCompose(profiles: string[] = []) {
  const args = [
    "compose",
    ...profiles.flatMap(profile => ["--profile", profile]),
    "config",
    "--format",
    "json",
  ];
  const result = spawnSync("docker", args, {
    cwd: root,
    encoding: "utf8",
    env: { PATH: process.env.PATH ?? "" },
  });
  expect(result.status, result.stderr).toBe(0);
  expect(result.stderr).not.toContain("variable is not set");
  return JSON.parse(result.stdout);
}

describe("self-host compose contract", () => {
  it("starts only the PostgreSQL queue backend by default", () => {
    const config = loadCompose();
    expect(config.services.foundationdb).toBeUndefined();
    expect(config.services["foundationdb-init"]).toBeUndefined();
    expect(config.services.api.depends_on["nuq-postgres"].condition).toBe(
      "service_healthy",
    );
  });

  it("retains local state and exposes health contracts", () => {
    const config = loadCompose();
    expect(config.volumes["redis-data"]).toBeDefined();
    expect(config.volumes["nuq-postgres-data"]).toBeDefined();
    expect(config.services.api.healthcheck.test.join(" ")).toContain(
      "/v0/health/readiness",
    );
  });

  it("keeps FoundationDB available behind an explicit profile", () => {
    const config = loadCompose(["fdb"]);
    expect(config.services.foundationdb).toBeDefined();
    expect(config.services["foundationdb-init"]).toBeDefined();
  });
});
```

- [ ] **Step 2: Run the Compose contract and verify it fails**

Run:

```bash
cd apps/api
pnpm exec vitest run src/__tests__/self-host/compose.test.ts
```

Expected: FAIL because FDB starts by default, state volumes and healthchecks are missing, PostgreSQL is not a healthy dependency, and unset variables emit warnings.

- [ ] **Step 3: Implement the default and optional profiles**

Apply these exact topology rules:

```yaml
services:
  api:
    depends_on:
      redis:
        condition: service_healthy
      playwright-service:
        condition: service_healthy
      rabbitmq:
        condition: service_healthy
      nuq-postgres:
        condition: service_healthy
    healthcheck:
      test: ["CMD-SHELL", "curl -fsS http://localhost:$${PORT}/v0/health/readiness"]
      interval: 10s
      timeout: 5s
      retries: 12
      start_period: 30s
  foundationdb:
    profiles: ["fdb"]
  foundationdb-init:
    profiles: ["fdb"]
```

Add Redis `redis-cli ping`, PostgreSQL `pg_isready`, and Playwright `/health` healthchecks. Mount `redis-data:/data` and `nuq-postgres-data:/var/lib/postgresql/data`. Change every optional `${NAME}` interpolation to `${NAME:-}` so an absent `.env` is quiet. Do not add Supabase, Autumn, Stripe, or cloud credentials to the default profile.

- [ ] **Step 4: Add the root self-host environment template**

```dotenv
PORT=3002
USE_DB_AUTHENTICATION=false
BULL_AUTH_KEY=local-only-change-me
POSTGRES_USER=firecrawl
POSTGRES_PASSWORD=firecrawl-local-password
# The bundled NuQ image configures pg_cron in the postgres database.
POSTGRES_DB=postgres
NUM_WORKERS_PER_QUEUE=2
CRAWL_CONCURRENT_REQUESTS=4
MAX_CONCURRENT_JOBS=2
BROWSER_POOL_SIZE=2
# OLLAMA_BASE_URL=http://host.docker.internal:11434/api
# MODEL_NAME=qwen2.5:7b
# MODEL_EMBEDDING_NAME=nomic-embed-text
# SEARXNG_ENDPOINT=http://host.docker.internal:8080
```

- [ ] **Step 5: Validate both Compose profiles**

Run:

```bash
docker compose config --quiet
docker compose --profile fdb config --quiet
cd apps/api
pnpm exec vitest run src/__tests__/self-host/compose.test.ts
```

Expected: all commands exit 0 without unset-variable warnings; Vitest PASS.

- [ ] **Step 6: Commit**

```bash
git add .env.example docker-compose.yaml apps/api/src/__tests__/self-host/compose.test.ts
git commit -m "feat(self-host): harden default compose stack"
```

### Task 4: Expose truthful self-host capabilities and a local playground

**Files:**
- Create: `apps/api/src/lib/self-host-capabilities.ts`
- Create: `apps/api/src/lib/self-host-capabilities.test.ts`
- Create: `apps/api/src/routes/self-host.ts`
- Create: `apps/api/public/playground.html`
- Modify: `apps/api/src/index.ts`
- Modify: `apps/api/Dockerfile`
- Modify: `apps/api/src/__tests__/snips/v2/self-host-onboarding.test.ts`

**Interfaces:**
- Produces: `getSelfHostCapabilities(config)`; `GET /v2/self-host/capabilities`; `GET /playground`; root response fields `mode` and `playground_url`.
- Consumes: `USE_DB_AUTHENTICATION`, `PLAYWRIGHT_MICROSERVICE_URL`, `SEARXNG_ENDPOINT`, `OLLAMA_BASE_URL`, `OPENAI_API_KEY`, and external-service URLs already present in config.

- [ ] **Step 1: Write failing capability unit tests**

```ts
import { describe, expect, it } from "vitest";
import { getSelfHostCapabilities } from "./self-host-capabilities";

describe("getSelfHostCapabilities", () => {
  it("describes a zero-key core installation truthfully", () => {
    const result = getSelfHostCapabilities({
      USE_DB_AUTHENTICATION: false,
      PLAYWRIGHT_MICROSERVICE_URL: "http://playwright-service:3000/scrape",
    });
    expect(result.mode).toBe("self-hosted");
    expect(result.authentication.required).toBe(false);
    expect(result.core.scrape.available).toBe(true);
    expect(result.core.search.provider).toBe("duckduckgo");
    expect(result.optional.ai.available).toBe(false);
    expect(result.unavailable.interact.reason).toMatch(/external browser service/i);
  });

  it("reports configured local providers without claiming Fire-engine parity", () => {
    const result = getSelfHostCapabilities({
      USE_DB_AUTHENTICATION: false,
      SEARXNG_ENDPOINT: "http://searxng:8080",
      OLLAMA_BASE_URL: "http://ollama:11434/api",
    });
    expect(result.core.search.provider).toBe("searxng");
    expect(result.optional.ai.provider).toBe("ollama");
    expect(result.unavailable.fireEngine.available).toBe(false);
  });
});
```

- [ ] **Step 2: Run the test and verify it fails**

Run:

```bash
cd apps/api
pnpm exec vitest run src/lib/self-host-capabilities.test.ts
```

Expected: FAIL because the module does not exist.

- [ ] **Step 3: Implement the capability contract and self-host-only router**

The response must have stable sections:

```ts
{
  mode: "self-hosted",
  authentication: { required: false, warning: "Trusted-network use only" },
  core: {
    scrape: { available: true, engine: "fetch+playwright" },
    crawl: { available: true },
    batchScrape: { available: true },
    map: { available: true, mode: "sitemap" },
    search: { available: true, provider: "duckduckgo" | "searxng" },
    parse: { available: true },
  },
  optional: {
    ai: { available: boolean, provider: "ollama" | "openai-compatible" | null },
  },
  unavailable: {
    fireEngine: { available: false, reason: string },
    interact: { available: false, reason: string },
    agent: { available: false, reason: string },
    research: { available: false, reason: string },
  },
}
```

Only mount the router when `isSelfHosted()` is true. A hosted-mode process must not expose `/playground` or describe hosted capabilities through this route.

- [ ] **Step 4: Build a dependency-free same-origin playground**

`playground.html` must:

- fetch `/v2/self-host/capabilities` on load and render Core/Optional/Unavailable badges;
- offer five operations: Scrape (`POST /v2/scrape`), Crawl (`POST /v2/crawl` + poll `GET /v2/crawl/:id`), Map (`POST /v2/map`), Search (`POST /v2/search`), and Batch (`POST /v2/batch/scrape` + poll `GET /v2/batch/scrape/:id`);
- omit `Authorization` unless the user explicitly enters a key;
- default scrape body to `{ "url": "https://example.com", "formats": ["markdown"] }`;
- show status, elapsed time, formatted JSON, and a Markdown/text preview;
- validate JSON before sending and surface HTTP error bodies;
- display a persistent warning that keyless mode must not be exposed publicly;
- contain all CSS and JavaScript inline, with no CDN or build-time dependency.

Register `GET /playground` with `res.sendFile(resolve(process.cwd(), "public/playground.html"))`. Copy `/app/public` into the API runtime image:

```dockerfile
COPY --from=build /app/public ./public
```

- [ ] **Step 5: Extend the onboarding snip**

Add assertions that `/v2/self-host/capabilities` returns self-host mode and that `/playground` returns HTML containing `Firecrawl Local Playground`, `/v2/scrape`, and no hard-coded `fc-YOUR_API_KEY`.

- [ ] **Step 6: Run unit and onboarding tests**

Run:

```bash
cd apps/api
pnpm exec vitest run src/lib/self-host-capabilities.test.ts
TEST_SUITE_SELF_HOSTED=true ALLOW_LOCAL_WEBHOOKS=true USE_DB_AUTHENTICATION=false pnpm harness pnpm test:snips:self-host
```

Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add apps/api/src/lib/self-host-capabilities.ts apps/api/src/lib/self-host-capabilities.test.ts apps/api/src/routes/self-host.ts apps/api/public/playground.html apps/api/src/index.ts apps/api/Dockerfile apps/api/src/__tests__/snips/v2/self-host-onboarding.test.ts
git commit -m "feat(self-host): add local capability discovery and playground"
```

### Task 5: Make JS and Python SDK local configuration consistent

**Files:**
- Modify: `apps/js-sdk/firecrawl/src/index.ts`
- Modify: `apps/js-sdk/firecrawl/src/__tests__/unit/v2/clientOptions.test.ts`
- Modify: `apps/python-sdk/firecrawl/client.py`
- Modify: `apps/python-sdk/firecrawl/v2/client.py`
- Modify: `apps/python-sdk/firecrawl/v2/client_async.py`
- Modify: `apps/python-sdk/tests/test_api_key_handling.py`

**Interfaces:**
- Produces: option precedence `explicit argument > FIRECRAWL_API_URL/FIRECRAWL_API_KEY > https://api.firecrawl.dev` for unified, v1, v2, sync, and async clients.
- Guarantees: an empty key is permitted for local URLs and for the API's intentional cloud keyless tier; Authorization is omitted when empty. Paid/authenticated cloud endpoints continue to return their server-side 401 rather than the SDK inventing credentials.

- [ ] **Step 1: Write failing JS tests**

Add a test that sets only `FIRECRAWL_API_URL=http://localhost:3002`, constructs `new Firecrawl()`, touches `.v1`, and asserts both v2 and v1 hold the local URL and empty key. Restore environment variables in `afterEach`.

- [ ] **Step 2: Run the JS test to verify it fails**

Run:

```bash
cd apps/js-sdk/firecrawl
pnpm exec jest src/__tests__/unit/v2/clientOptions.test.ts --runInBand
```

Expected: FAIL because the unified client passes unresolved raw options into its lazy v1 client.

- [ ] **Step 3: Resolve JS options once**

In `Firecrawl` constructor, derive:

```ts
const apiKey = resolved.apiKey ?? process.env.FIRECRAWL_API_KEY ?? null;
const apiUrl =
  resolved.apiUrl ??
  process.env.FIRECRAWL_API_URL ??
  "https://api.firecrawl.dev";
const normalized = { ...resolved, apiKey, apiUrl };
super(normalized);
this._v1Opts = { apiKey, apiUrl };
```

Keep the cloud client’s existing key/keyless policy; do not synthesize a fake cloud key.

- [ ] **Step 4: Write failing Python tests**

Cover unified, synchronous v2, and asynchronous v2 clients with only `FIRECRAWL_API_URL=http://localhost:3002` set. Assert the resolved URL is local and `api_key is None`. Change the existing cloud-policy tests so sync and async both allow construction without a key for the API's keyless scrape/search/interact tier; authenticated methods remain enforced by the server.

- [ ] **Step 5: Run the Python tests to verify they fail**

Run:

```bash
cd apps/python-sdk
pytest tests/test_api_key_handling.py -q
```

Expected: FAIL because unified/sync/async URL defaults and keyless policy are inconsistent.

- [ ] **Step 6: Centralize Python option resolution**

Change `api_url` defaults to `None` where necessary, then resolve:

```py
resolved_api_url = (
    api_url
    or os.getenv("FIRECRAWL_API_URL")
    or "https://api.firecrawl.dev"
)
resolved_api_key = api_key if api_key is not None else os.getenv("FIRECRAWL_API_KEY")
```

Pass these same resolved values to unified v1/v2 sync/async clients. A non-cloud URL with no key must be accepted and its HTTP layer must omit Authorization.

- [ ] **Step 7: Run JS and Python tests**

Run both focused commands from Steps 2 and 5. Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add apps/js-sdk/firecrawl/src/index.ts apps/js-sdk/firecrawl/src/__tests__/unit/v2/clientOptions.test.ts apps/python-sdk/firecrawl/client.py apps/python-sdk/firecrawl/v2/client.py apps/python-sdk/firecrawl/v2/client_async.py apps/python-sdk/tests/test_api_key_handling.py
git commit -m "fix(sdk): make self-host configuration consistent"
```

### Task 6: Rewrite the self-host guide around the verified product boundary

**Files:**
- Modify: `SELF_HOST.md`
- Modify: `CONTRIBUTING.md`
- Modify: `README.md`

**Interfaces:**
- Consumes: the Compose command, capability endpoint, Playground URL, readiness endpoint, and test script delivered above.
- Produces: one canonical self-host setup and a truthful feature matrix.

- [ ] **Step 1: Replace the manual two-command quick start**

Document:

```bash
cp .env.example .env
docker compose up --build --wait
```

Then link `http://localhost:3002/playground`, `http://localhost:3002/v0/health/readiness`, and provide this zero-key smoke request:

```bash
curl -fsS http://localhost:3002/v2/scrape \
  -H 'Content-Type: application/json' \
  -d '{"url":"https://example.com","formats":["markdown"]}'
```

- [ ] **Step 2: Add an exact Core/Optional/Unavailable matrix**

List Core as scrape/crawl/batch/map/search/parse; Optional as SearXNG, proxy, Ollama/OpenAI-compatible AI, authenticated public deployment; Unavailable without extra services as Fire-engine anti-blocking/actions/screenshots/branding, browser/interact, agent, research, cloud index/change tracking, and enterprise integrations.

- [ ] **Step 3: Correct conflicting and stale instructions**

State that Compose reads the root `.env`, change the API template’s self-host auth example to false or clearly mark it contributor/cloud-oriented, correct search from “Google by default” to “SearXNG when configured, otherwise DuckDuckGo,” and fix Ollama-in-Docker to `host.docker.internal` or a Compose service name.

- [ ] **Step 4: Document security and license obligations**

State that `USE_DB_AUTHENTICATION=false` accepts unauthenticated requests as one local tenant and must be placed behind a firewall/reverse-proxy auth before Internet exposure. Retain robots.txt/responsible-use guidance. Explain that modified AGPL network deployments must offer their corresponding source to network users and that third-party services keep their own terms.

- [ ] **Step 5: Run documentation and final verification**

Run:

```bash
docker compose config --quiet
rg -n "api.firecrawl.dev|fc-YOUR_API_KEY|localhost:11434/api|default.*Google" SELF_HOST.md .env.example apps/api/public/playground.html
git diff --check
```

Expected: Compose validates, no hard-coded cloud credential remains in the local quick start or Playground, Docker Ollama guidance is reachable, and no whitespace errors exist.

- [ ] **Step 6: Commit**

```bash
git add SELF_HOST.md CONTRIBUTING.md README.md
git commit -m "docs(self-host): document the zero-key core distribution"
```

### Task 7: Integrated verification

**Files:**
- Verify only; fix files from Tasks 1-6 if a test exposes an issue.

**Interfaces:**
- Consumes: every deliverable above.
- Produces: a tested local working tree ready for review.

- [ ] **Step 1: Run static and unit verification**

```bash
docker compose config --quiet
docker compose --profile fdb config --quiet
cd apps/api
pnpm exec vitest run src/services/readiness.test.ts src/lib/self-host-capabilities.test.ts src/__tests__/self-host/compose.test.ts src/__tests__/snips/v2/idmux.test.ts
```

Expected: PASS.

- [ ] **Step 2: Run the self-host harness snip**

```bash
cd apps/api
TEST_SUITE_SELF_HOSTED=true ALLOW_LOCAL_WEBHOOKS=true USE_DB_AUTHENTICATION=false pnpm harness pnpm test:snips:self-host
```

Expected: readiness is 200, Playground and capabilities are served, anonymous scrape succeeds, and invalid anonymous scrape returns 400.

- [ ] **Step 3: Run SDK verification**

```bash
cd apps/js-sdk/firecrawl
pnpm exec jest src/__tests__/unit/v2/clientOptions.test.ts --runInBand
cd ../../../apps/python-sdk
pytest tests/test_api_key_handling.py -q
```

Expected: both suites PASS.

- [ ] **Step 4: Validate the built Compose stack when network/build resources are available**

```bash
docker compose up --build --wait
curl -fsS http://localhost:3002/v0/health/readiness
curl -fsS http://localhost:3002/v2/self-host/capabilities
curl -fsS http://localhost:3002/playground
```

Expected: Compose reaches healthy state and all three endpoints return successful responses. Stop with `docker compose down`; do not add `-v`, so persistent data is retained.

- [ ] **Step 5: Review final scope and worktree**

```bash
git diff --check
git status --short
git diff --stat
```

Expected: only planned files changed, no secrets or generated artifacts are present, and no hosted auth/billing/security path was weakened.
