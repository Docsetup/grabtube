import {
  bigint,
  doublePrecision,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * One row per requested download job.
 * The heavy lifting is performed by the yt-dlp binary in a child process while
 * progress is mirrored into this table so the UI can poll it.
 */
export const downloadJobs = pgTable(
  "download_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),

    // source video
    sourceUrl: text("source_url").notNull(),
    videoId: text("video_id").notNull(),
    title: text("title").notNull(),
    channel: text("channel"),
    durationSeconds: integer("duration_seconds"),
    thumbnailUrl: text("thumbnail_url"),

    // requested output
    kind: text("kind").notNull(), // "video" | "audio"
    quality: text("quality").notNull(), // "1080" | "320" | ...
    container: text("container").notNull(), // "mp4" | "mp3" | "m4a" | "opus" | "wav"

    // lifecycle
    status: text("status").notNull().default("queued"), // queued | downloading | processing | ready | error | canceled
    progress: doublePrecision("progress").notNull().default(0),
    speed: text("speed"),
    etaSeconds: integer("eta_seconds"),
    stage: text("stage"),

    totalBytes: bigint("total_bytes", { mode: "number" }),
    downloadedBytes: bigint("downloaded_bytes", { mode: "number" }),

    fileName: text("file_name"),
    filePath: text("file_path"),
    fileSize: bigint("file_size", { mode: "number" }),
    error: text("error"),

    downloadCount: integer("download_count").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
  },
  (table) => [index("download_jobs_created_at_idx").on(table.createdAt)],
);

export type DownloadJobRow = typeof downloadJobs.$inferSelect;
export type NewDownloadJob = typeof downloadJobs.$inferInsert;
