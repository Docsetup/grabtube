#!/usr/bin/env node
/**
 * Creates the download_jobs table if it does not already exist.
 *
 * Runs at container start instead of `npx drizzle-kit push`, because
 * drizzle-kit is a devDependency and is therefore absent from the production
 * image (`npm ci --omit=dev`). This script only needs `pg`, which is a runtime
 * dependency, so it works everywhere the app does.
 *
 * The columns intentionally match src/db/schema.ts exactly. It is idempotent:
 * safe to run on every boot.
 */

const { Client } = require("pg");

const DATABASE_URL = process.env.DATABASE_URL;

if (!DATABASE_URL) {
  console.warn("[init-db] DATABASE_URL is not set — skipping schema creation.");
  process.exit(0);
}

const sslNeeded = /sslmode=require|neon\.tech|supabase\.co|render\.com/i.test(DATABASE_URL);

const SQL = `
CREATE TABLE IF NOT EXISTS download_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_url text NOT NULL,
  video_id text NOT NULL,
  title text NOT NULL,
  channel text,
  duration_seconds integer,
  thumbnail_url text,
  kind text NOT NULL,
  quality text NOT NULL,
  container text NOT NULL,
  status text NOT NULL DEFAULT 'queued',
  progress double precision NOT NULL DEFAULT 0,
  speed text,
  eta_seconds integer,
  stage text,
  total_bytes bigint,
  downloaded_bytes bigint,
  file_name text,
  file_path text,
  file_size bigint,
  error text,
  download_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  expires_at timestamptz
);

CREATE INDEX IF NOT EXISTS download_jobs_created_at_idx ON download_jobs (created_at);
`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  for (let attempt = 1; attempt <= 6; attempt += 1) {
    const client = new Client({
      connectionString: DATABASE_URL,
      ssl: sslNeeded ? { rejectUnauthorized: false } : undefined,
    });

    try {
      await client.connect();
      await client.query(SQL);
      const result = await client.query(
        "select count(*)::int as columns from information_schema.columns where table_name = 'download_jobs'",
      );
      console.log(
        `[init-db] schema ready (attempt ${attempt}, ${result.rows[0].columns} columns on download_jobs).`,
      );
      await client.end();
      process.exit(0);
    } catch (error) {
      try {
        await client.end();
      } catch {
        // ignore
      }
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`[init-db] attempt ${attempt} failed: ${message}`);

      if (attempt === 6) {
        console.error("[init-db] could not create the schema. The app will start anyway and retry on the next request.");
        process.exit(0); // non-fatal: the app's own retry logic may still recover
      }

      // Free Postgres (Neon) may still be resuming from auto-suspend here.
      await sleep(1500 * attempt);
    }
  }
}

void main();
