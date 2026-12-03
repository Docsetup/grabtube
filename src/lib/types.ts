export type MediaKind = "video" | "audio";

export type VideoFormatOption = {
  itag: string;
  height: number;
  label: string;
  ext: string;
  fps: number | null;
  codec: string | null;
  filesize: number | null;
  needsMerge: boolean;
};

export type AudioFormatOption = {
  id: string;
  label: string;
  container: string;
  ext: string;
  bitrateKbps: number | null;
  description: string;
  requiresFfmpeg: boolean;
};

export type VideoSummary = {
  id: string;
  url: string;
  title: string;
  channel: string | null;
  channelUrl: string | null;
  durationSeconds: number | null;
  thumbnail: string | null;
  viewCount: number | null;
  uploadDate: string | null;
  descriptionSnippet: string | null;
  isLive: boolean;
  formats: VideoFormatOption[];
  audio: AudioFormatOption[];
  bestMuxedHeight: number | null;
};

export type JobStatus =
  | "queued"
  | "downloading"
  | "processing"
  | "ready"
  | "error"
  | "canceled"
  | "expired";

export type JobDto = {
  id: string;
  sourceUrl: string;
  videoId: string;
  title: string;
  channel: string | null;
  thumbnail: string | null;
  durationSeconds: number | null;
  kind: MediaKind;
  quality: string;
  container: string;
  status: JobStatus;
  progress: number;
  speed: string | null;
  etaSeconds: number | null;
  stage: string | null;
  totalBytes: number | null;
  downloadedBytes: number | null;
  fileName: string | null;
  fileSize: number | null;
  error: string | null;
  downloadCount: number;
  createdAt: string;
  finishedAt: string | null;
  expiresAt: string | null;
  fileUrl: string | null;
};
