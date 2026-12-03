import "dotenv/config";

/**
 * Drizzle Kit configuration.
 *
 * Reads DATABASE_URL from .env so the schema is always pushed to the database
 * the app actually connects to. (The previous drizzle.config.json hard-coded a
 * database name, which silently ignored .env and created the table in the
 * wrong database.)
 */
const url = process.env.DATABASE_URL;

if (!url) {
  throw new Error(
    "DATABASE_URL is not set. Copy .env.example to .env and set it before running drizzle-kit.",
  );
}

export default {
  dialect: "postgresql" as const,
  schema: "./src/db/schema.ts",
  dbCredentials: {
    url,
  },
};
