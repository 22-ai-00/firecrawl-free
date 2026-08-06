import { Request, Response } from "express";
import { config } from "../../config";

/**
 * Reports which capabilities this instance actually has, based on the
 * current configuration. Lets self-hosted users see at a glance what
 * works (scrape, crawl, AI, search, etc.) without having to scrape
 * something or read the logs.
 *
 * Free/self-hosted instances will show fire-engine, index, exchange,
 * and billing as "unavailable" — that is expected and intentional.
 */
export function getCapabilities() {
  const has = (v: string | undefined) => v !== undefined && v !== "";

  const freeMode = config.FREE_MODE === true;

  const engines = {
    fetch: true, // always available
    pdf: true,
    document: true,
    playwright: has(config.PLAYWRIGHT_MICROSERVICE_URL),
    fireEngine: !freeMode && has(config.FIRE_ENGINE_BETA_URL),
    index: !freeMode && has(config.INDEX_DATABASE_URL),
    wikipedia:
      has(config.WIKIPEDIA_ENTERPRISE_USERNAME) &&
      has(config.WIKIPEDIA_ENTERPRISE_PASSWORD),
    xTwitter:
      !freeMode &&
      (has(config.XAI_API_KEY) || config.USE_DB_AUTHENTICATION === true),
  };

  const ai = {
    enabled:
      has(config.OPENAI_API_KEY) ||
      has(config.OLLAMA_BASE_URL) ||
      has(config.OPENROUTER_API_KEY) ||
      has(config.XAI_API_KEY),
    provider: has(config.OLLAMA_BASE_URL)
      ? "ollama"
      : has(config.OPENAI_API_KEY)
        ? "openai"
        : has(config.OPENROUTER_API_KEY)
          ? "openrouter"
          : has(config.XAI_API_KEY)
            ? "xai"
            : "none",
    model: config.MODEL_NAME || null,
    extract:
      has(config.OPENAI_API_KEY) ||
      has(config.OLLAMA_BASE_URL) ||
      has(config.OPENROUTER_API_KEY),
  };

  const search = {
    default: has(config.SEARXNG_ENDPOINT)
      ? "searxng"
      : has(config.FIRE_ENGINE_BETA_URL)
        ? "fire-engine"
        : "duckduckgo",
    searxng: has(config.SEARXNG_ENDPOINT),
    fireEngine: has(config.FIRE_ENGINE_BETA_URL),
    duckduckgo: true, // always the fallback
  };

  const auth = {
    enabled: config.USE_DB_AUTHENTICATION === true,
    keyless: config.USE_DB_AUTHENTICATION !== true,
    billing: has(config.AUTUMN_SECRET_KEY),
  };

  const features = {
    scrape: true,
    crawl: true,
    map: true,
    batchScrape: true,
    search: true,
    parse: true,
    extract: ai.extract,
    agent: ai.extract,
    screenshots: engines.fireEngine,
    actions: engines.fireEngine,
    stealthProxy: engines.fireEngine || has(config.PROXY_SERVER),
    branding: engines.fireEngine,
    audioVideo: engines.fireEngine,
    indexCache: engines.index,
    webhooks: has(config.NUQ_RABBITMQ_URL),
  };

  return {
    freeMode,
    engines,
    ai,
    search,
    auth,
    features,
    notes: freeMode
      ? [
          "FREE_MODE is on: this is a free/self-hosted instance with all paid/cloud features disabled.",
          "Core scrape/crawl/map/search work without any API key.",
          "fire-engine (anti-bot, stealth, proxies, actions, screenshots) is a cloud-only service.",
          "Enable AI with OLLAMA_BASE_URL (local/free) or OPENAI_API_KEY.",
          "Better search: set SEARXNG_ENDPOINT to a self-hosted SearXNG instance.",
        ]
      : [
          "This is a self-hosted/free instance. Core scrape/crawl/map/search work without any API key.",
          "fire-engine (anti-bot, stealth, proxies, actions, screenshots) is a cloud-only service.",
          "Enable AI with OLLAMA_BASE_URL (local/free) or OPENAI_API_KEY.",
          "Better search: set SEARXNG_ENDPOINT to a self-hosted SearXNG instance.",
        ],
  };
}

export async function capabilitiesController(
  _req: Request,
  res: Response,
): Promise<void> {
  res.json(getCapabilities());
}
