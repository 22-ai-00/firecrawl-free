import type * as FDBModule from "foundationdb";
import type { Database } from "foundationdb";
import { config } from "../../../config";

// The foundationdb package loads libfdb_c at require-time. Keep the require
// lazy so processes that never touch the FDB backend (PG-only deploys, unit
// tests, environments without the client library) can still boot.
let fdbModule: typeof FDBModule | null = null;

export function getFdb(): typeof FDBModule {
  if (fdbModule === null) {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    fdbModule = require("foundationdb") as typeof FDBModule;
    fdbModule.setAPIVersion(720);
  }
  return fdbModule;
}

let db: Database | null = null;
type FdbDatabaseFactory = () => Database;
type FdbHealthCheckState = {
  checkedAt: number;
  ok: boolean;
};
const inFlightHealthChecks = new WeakMap<
  FdbDatabaseFactory,
  Map<number, Promise<boolean>>
>();
const lastHealthChecks = new WeakMap<
  FdbDatabaseFactory,
  Map<number, FdbHealthCheckState>
>();

export function getNuqFdbDatabase(): Database {
  if (db === null) {
    db = getFdb().open(config.FDB_CLUSTER_FILE);
  }
  return db;
}

export function isFdbConfigured(): boolean {
  return !!config.FDB_CLUSTER_FILE || config.NUQ_BACKEND === "fdb";
}

function timeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`FDB operation timed out after ${timeoutMs}ms`)),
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

export async function withFdbTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
): Promise<T> {
  return timeout(promise, timeoutMs);
}

export async function nuqFdbHealthCheck(
  timeoutMs = 1000,
  getDatabase: FdbDatabaseFactory = getNuqFdbDatabase,
): Promise<boolean> {
  const now = Date.now();
  const lastHealthCheck = lastHealthChecks.get(getDatabase)?.get(timeoutMs);
  if (lastHealthCheck && now - lastHealthCheck.checkedAt < 5000) {
    return lastHealthCheck.ok;
  }

  let inFlightByTimeout = inFlightHealthChecks.get(getDatabase);
  const inFlight = inFlightByTimeout?.get(timeoutMs);
  if (inFlight) {
    return inFlight;
  }

  const promise = (async () => {
    try {
      await timeout(
        getDatabase().doTn(
          async tn => {
            await tn.getReadVersion();
          },
          { timeout: timeoutMs },
        ),
        timeoutMs,
      );
      let healthByTimeout = lastHealthChecks.get(getDatabase);
      if (!healthByTimeout) {
        healthByTimeout = new Map();
        lastHealthChecks.set(getDatabase, healthByTimeout);
      }
      healthByTimeout.set(timeoutMs, { checkedAt: now, ok: true });
      return true;
    } catch {
      let healthByTimeout = lastHealthChecks.get(getDatabase);
      if (!healthByTimeout) {
        healthByTimeout = new Map();
        lastHealthChecks.set(getDatabase, healthByTimeout);
      }
      healthByTimeout.set(timeoutMs, { checkedAt: now, ok: false });
      return false;
    }
  })();

  if (!inFlightByTimeout) {
    inFlightByTimeout = new Map();
    inFlightHealthChecks.set(getDatabase, inFlightByTimeout);
  }
  inFlightByTimeout.set(timeoutMs, promise);
  try {
    return await promise;
  } finally {
    const currentByTimeout = inFlightHealthChecks.get(getDatabase);
    if (currentByTimeout?.get(timeoutMs) === promise) {
      currentByTimeout.delete(timeoutMs);
      if (currentByTimeout.size === 0) {
        inFlightHealthChecks.delete(getDatabase);
      }
    }
  }
}
