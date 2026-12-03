import type { DownloadJobRow } from "@/db/schema";
import type { JobDto, JobStatus } from "./types";

export function toJobDto(row: DownloadJobRow): JobDto {
  return {
    id: row.id,
    sourceUrl: row.sourceUrl,
    videoId: row.videoId,
    title: row.title,
    channel: row.channel,
    thumbnail: row.thumbnailUrl,
    durationSeconds: row.durationSeconds,
    kind: row.kind as "video" | "audio",
    quality: row.quality,
    container: row.container,
    status: row.status as JobStatus,
    progress: Math.round((row.progress ?? 0) * 10) / 10,
    speed: row.speed,
    etaSeconds: row.etaSeconds,
    stage: row.stage,
    totalBytes: row.totalBytes ?? null,
    downloadedBytes: row.downloadedBytes ?? null,
    fileName: row.fileName ?? null,
    fileSize: row.fileSize ?? null,
    error: row.error ?? null,
    downloadCount: row.downloadCount,
    createdAt: row.createdAt.toISOString(),
    finishedAt: row.finishedAt ? row.finishedAt.toISOString() : null,
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    fileUrl: row.status === "ready" ? `/api/jobs/${row.id}/file` : null,
  };
}

export function sanitizeFileName(title: string, ext: string): string {
  const cleaned = title
    .normalize("NFKD")
    .replace(/[^\w\s.-]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 90)
    .replace(/\s/g, "_");
  const safe = cleaned.length ? cleaned : "youtube_download";
  return `${safe}.${ext}`;
}

export function formatSize(bytes: number | null | undefined): string {
  return formatBytes(bytes) === "—" ? "size unknown" : formatBytes(bytes);
}

export function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return "—";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 10 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

export function formatDuration(seconds: number | null | undefined): string {
  if (!seconds || seconds <= 0) return "—";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  const pad = (n: number) => String(n).padStart(2, "0");
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(secs)}` : `${minutes}:${pad(secs)}`;
}

export function formatEta(seconds: number | null | undefined): string {
  if (!seconds || seconds <= 0) return "—";
  return formatDuration(seconds);
}
