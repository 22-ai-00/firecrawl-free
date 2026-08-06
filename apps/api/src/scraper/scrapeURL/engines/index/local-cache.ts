import crypto from "crypto";
import IORedis from "ioredis";
import { config } from "../../../../config";
import { logger as _logger } from "../../../../lib/logger";
import { Document } from "../../../../controllers/v1/types";
import { EngineScrapeResult } from "..";
import { Meta } from "../..";
import { IndexMissError, NoCachedDataError } from "../../error";
import { normalizeURLForIndex, hashURL } from "../../../../services";

const KEY_PREFIX = "localidx:";
// Default TTL: 7 days. Hygiene only — a stale entry that is older than the
// caller's maxAge is treated as a miss at read time, so the TTL just bounds
// Redis memory growth.
const DEFAULT_TTL_SECONDS = 7 * 24 * 60 * 60;
const TTL_SECONDS = config.LOCAL_INDEX_CACHE_TTL_SECONDS ?? DEFAULT_TTL_SECONDS;
// Fail fast: never queue commands while disconnected; a cache error must
// degrade to a normal scrape, never block it.
const READ_TIMEOUT_MS = 150;

export const useLocalIndexCache =
  config.LOCAL_INDEX_CACHE === true &&
  config.REDIS_URL !== undefined &&
  config.REDIS_URL !== "";

const localIndexRedis: IORedis | null = useLocalIndexCache
  ? new IORedis(config.REDIS_URL!, {
      enableAutoPipelining: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
    })
  : null;

localIndexRedis?.on("error", error => {
  _logger.warn("Local index cache Redis connection error", {
    module: "local-index-cache",
    error,
  });
});

type LocalIndexCacheEntry = {
  markdown?: string;
  html?: string;
  metadata: Record<string, unknown>;
  fetched_at: string; // ISO timestamp
};

function cacheKeyFor(url: string): string {
  const normalized = normalizeURLForIndex(url);
  const urlHash = hashURL(normalized).toString("hex");
  return KEY_PREFIX + urlHash;
}

/**
 * Read path. Returns a cached EngineScrapeResult when fresh, else throws
 * IndexMissError so the waterfall falls through to real engines.
 */
export async function scrapeURLWithLocalIndexCache(
  meta: Meta,
): Promise<EngineScrapeResult> {
  // Without an explicit maxAge the caller is not asking for cached data;
  // behave like a miss and let real engines run.
  if (meta.options.maxAge === undefined || meta.options.maxAge <= 0) {
    throw new IndexMissError();
  }

  // minAge requests have different no-data semantics (NoCachedDataError, no
  // waterfall). The local cache does not track "minimum age" precisely enough
  // to honor them, so opt out and let the cloud index / real engines handle.
  if (meta.options.minAge !== undefined) {
    throw new NoCachedDataError();
  }

  const key = cacheKeyFor(meta.url);

  let raw: string | null;
  try {
    raw = await Promise.race([
      localIndexRedis!.get(key),
      new Promise<null>(resolve =>
        setTimeout(() => resolve(null), READ_TIMEOUT_MS),
      ),
    ]);
  } catch (error) {
    meta.logger.warn("Local index cache read failed; treating as miss", {
      error,
    });
    throw new IndexMissError();
  }

  if (raw === null) {
    throw new IndexMissError();
  }

  let entry: LocalIndexCacheEntry;
  try {
    entry = JSON.parse(raw) as LocalIndexCacheEntry;
  } catch {
    // Corrupt payload: drop it and miss.
    localIndexRedis!.del(key).catch(() => {});
    throw new IndexMissError();
  }

  const fetchedAt = new Date(entry.fetched_at).getTime();
  const ageMs = Date.now() - fetchedAt;
  if (Number.isNaN(ageMs) || ageMs > meta.options.maxAge) {
    // Stale: not a hit. Leave the key (TTL will reap it) and miss.
    throw new IndexMissError();
  }

  meta.logger.debug("Local index cache hit", {
    module: "local-index-cache",
    ageMs,
    maxAge: meta.options.maxAge,
  });

  return {
    url: (entry.metadata?.url as string) ?? meta.url,
    html: entry.html ?? "",
    markdown: entry.markdown,
    statusCode: (entry.metadata?.statusCode as number) ?? 200,
    error: entry.metadata?.error as string | undefined,
    contentType: entry.metadata?.contentType as string | undefined,
    cacheInfo: { created_at: new Date(entry.fetched_at) },
    proxyUsed:
      (entry.metadata?.proxyUsed as "basic" | "stealth" | undefined) ?? "basic",
  };
}

/**
 * Write path. Called from the transformer stack after a successful scrape.
 * Fire-and-forget; errors are logged and never break the scrape response.
 */
export function saveDocumentToLocalIndexCache(
  meta: Meta,
  document: Document,
): Document {
  if (!useLocalIndexCache || localIndexRedis === null) {
    return document;
  }

  // Mirror the cloud index's cacheability gating so we don't store
  // capability-specific or user-specific results that would be wrong to serve
  // to a later, different request.
  const shouldCache =
    meta.options.storeInCache &&
    !meta.internalOptions.isParse &&
    !meta.internalOptions.zeroDataRetention &&
    meta.winnerEngine !== "index" &&
    meta.winnerEngine !== "index;documents" &&
    meta.winnerEngine !== "exchange" &&
    (meta.options.headers === undefined ||
      Object.keys(meta.options.headers).length === 0) &&
    (meta.options.actions === undefined || meta.options.actions.length === 0) &&
    meta.options.profile === undefined;

  if (!shouldCache) {
    return document;
  }

  const key = cacheKeyFor(meta.url);
  const entry: LocalIndexCacheEntry = {
    markdown: document.markdown,
    html: document.rawHtml,
    metadata: {
      url:
        document.metadata.url ??
        document.metadata.sourceURL ??
        meta.rewrittenUrl ??
        meta.url,
      statusCode: document.metadata.statusCode,
      error: document.metadata.error,
      contentType: document.metadata.contentType,
      title: document.metadata.title,
      description: document.metadata.description,
      proxyUsed: document.metadata.proxyUsed,
    },
    fetched_at: new Date().toISOString(),
  };

  (async () => {
    try {
      await localIndexRedis.set(key, JSON.stringify(entry), "EX", TTL_SECONDS);
    } catch (error) {
      meta.logger.warn("Failed to save document to local index cache", {
        error,
      });
    }
  })();

  return document;
}
