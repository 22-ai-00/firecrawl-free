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

  it("reports dependency readiness without authentication", async () => {
    const response = await request(TEST_API_URL).get("/v0/health/readiness");
    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({
      status: "ready",
      checks: {
        redis: { status: "ok" },
        queue: { status: "ok" },
        rabbitmq: { status: "ok" },
        playwright: { status: "ok" },
      },
    });
  });

  it(
    "scrapes without an Authorization header",
    async () => {
      const response = await request(TEST_API_URL)
        .post("/v2/scrape")
        .send({ url: targetUrl, formats: ["markdown"] });
      expect(response.statusCode).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.data.markdown).toContain(
        "Firecrawl self-host smoke",
      );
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
