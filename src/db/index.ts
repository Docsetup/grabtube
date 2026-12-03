import { drizzle } from "drizzle-orm/node-postgres";
import { Pool, type PoolConfig } from "pg";

/**
 * PostgreSQL connection with reconnect resilience.
 *
 * This matters for free hosting: free serverless Postgres (Neon, Supabase free)
 * auto-suspends the database after ~5 minutes of inactivity. When that happens
 * every already-open socket in the pool goes stale, and the next request fails
 * with "Connection terminated unexpectedly" or "terminating connection due to
 * idle-session timeout". A plain Pool makes the whole app 500 until the process
 * is restarted — unacceptable for an unattended 24/7 deployment.
 *
 * Strategy:
 *  1. Keep the pool small and connections short-lived (idleTimeoutMillis) so we
 *     rarely hold a socket long enough for the provider to kill it.
 *  2. Retry the whole query a few times with backoff — the first attempt after a
 *     cold start both wakes the database and fails, so the retry succeeds.
 *  3. Give up and throw so the caller can report a real error.
 */

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error("DATABASE_URL is required");
}

const baseConfig: PoolConfig = {
  connectionString: databaseUrl,
  // Provider-managed Postgres usually wants SSL. Serverless providers (Neon,
  // Supabase) REQUIRE it; a local Postgres ignores the flag when it isn't
  // enforcing TLS, so enabling it unconditionally is the safe default.
  ssl: /sslmode=require|neon\.tech|supabase\.co|render\.com/i.test(databaseUrl)
    ? { rejectUnauthorized: false }
    : undefined,
  max: 5,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 15_000,
};

const globalForDb = globalThis as typeof globalThis & {
  __arenaNextJsPostgresqlPool?: Pool;
  __arenaPoolConfig?: PoolConfig;
};

const pool = globalForDb.__arenaNextJsPostgresqlPool ?? new Pool(baseConfig);
globalForDb.__arenaNextJsPostgresqlPool = pool;

// If a pooled client dies in a way Postgres reports as non-fatal, drop it
// instead of handing the broken socket to the next caller.
pool.on("error", (error) => {
  console.error("[db] idle client error (pool will recover):", error.message);
});

export { pool };

export const db = drizzle(pool);

const RETRYABLE = [
  "connection terminated unexpectedly",
  "terminating connection due to",
  "connection refused",
  "the database system is starting up",
  "connection timeout",
  "ECONNRESET",
  "EPIPE",
  "ETIMEDOUT",
  "socket has ended",
  "server closed the connection unexpectedly",
];

function isRetryable(error: unknown): boolean {
  const message = error instanceof Error ? error.message.toLowerCase() : String(error);
  return RETRYABLE.some((needle) => message.includes(needle));
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Runs a database operation, retrying on connection-level failures.
 *
 * Free Postgres tiers suspend themselves after idle; the first query after a
 * cold start frequently fails while the database wakes up. Retrying here turns
 * those transient errors into a ~1-3 second delay instead of a 500.
 */
export async function withDbRetry<T>(
  operation: () => Promise<T>,
  { attempts = 4, label = "query" }: { attempts?: number; label?: string } = {},
): Promise<T> {
  let lastError: unknown;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;

      if (!isRetryable(error)) throw error;
      if (attempt === attempts) break;

      const delay = 300 * 2 ** (attempt - 1);
      console.warn(
        `[db] ${label} failed (attempt ${attempt}/${attempts}), retrying in ${delay}ms:`,
        error instanceof Error ? error.message : error,
      );
      await sleep(delay);
    }
  }

  throw lastError;
}

/** Cheap connectivity probe used by /api/health. */
export async function pingDatabase(): Promise<boolean> {
  try {
    await withDbRetry(async () => {
      await pool.query("select 1");
    }, { label: "ping", attempts: 3 });
    return true;
  } catch (error) {
    console.error("[db] ping failed:", error instanceof Error ? error.message : error);
    return false;
  }
}
