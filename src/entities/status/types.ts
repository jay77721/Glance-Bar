export type HubMode = "idle" | "music" | "aiProgress" | "download" | "notification" | "multiTask";

export type HubTask = {
  id: string;
  type: "music" | "ai" | "download" | "notification" | "media" | "clipboard" | "focus" | "system";
  title: string;
  subtitle: string;
  progress?: number;
  accent: "pink" | "blue" | "green" | "cyan";
  source?: "mock" | "system";
  metadata?: Record<string, unknown>;
};

export type DownloadObservationStatus = "active" | "completed" | "ended_unknown" | "error";

export type ProgressAccuracy = "none" | "estimated" | "exact";
export type DownloadProgressAccuracy = ProgressAccuracy;

export type DownloadObservationCode = "available" | "unsupported" | "permission-denied" | "error";

export type DownloadObservation = {
  status: "idle" | DownloadObservationStatus;
  activeDownloads: number;
  progress?: number;
  progressAccuracy: DownloadProgressAccuracy;
  controllable: boolean;
  code: DownloadObservationCode;
  checkedAt: number;
};

export type MediaSupportedActions = {
  play: boolean;
  pause: boolean;
  previous: boolean;
  next: boolean;
};

export type MediaSessionPayload = {
  available: boolean;
  controllable?: boolean;
  supportedActions?: MediaSupportedActions;
  playbackStatus: "playing" | "paused" | "unavailable" | "unsupported";
  progress: number;
  positionMs?: number;
  durationMs?: number;
  title?: string;
  artist?: string;
};

export type MediaSessionCode =
  | "available"
  | "not-playing"
  | "unsupported"
  | "provider-failed"
  | "sta-timeout"
  | "no-session"
  | "no-playback-info"
  | "no-status"
  | "no-timeline";

export type MediaSessionObservation = MediaSessionPayload & {
  code: MediaSessionCode;
  checkedAt: number;
};

export type ClipboardPayload = {
  copiedAt: number;
};

export type FocusAssistPayload = {
  active: boolean;
  profile: string;
  code?: FocusAssistCode;
  controllable?: boolean;
  checkedAt: number;
};

export type FocusAssistCode = "available" | "unsupported" | "permission-denied" | "error";

export type SystemPerformancePayload = {
  cpu: number;
  memory: number;
  downloadSpeed: number;
  uploadSpeed: number;
  quality: "live" | "fallback" | "stale" | "unavailable";
  /** Monotonic observation time supplied by the runtime boundary. */
  checkedAt?: number;
  /** Bounded diagnostic code; raw native errors never cross the boundary. */
  code?:
    | "available"
    | "unsupported"
    | "permission-denied"
    | "malformed"
    | "timeout"
    | "invoke-failed"
    | "unavailable";
};

export type HubEvent = {
  id: string;
  type: "music" | "ai" | "download" | "notification" | "media" | "clipboard" | "focus" | "system";
  source:
    | "mock"
    | "system"
    | "music"
    | "download"
    | "ai"
    | "notification"
    | "media"
    | "clipboard"
    | "focus"
    | "git"
    | "docker"
    | "npm";
  /** Origin of the observation, independent from the provider kind in `source`. */
  origin?: "mock" | "system";
  createdAt: number;
  expiresAt?: number;
  progress?: number;
  payload?:
    | MusicState
    | NotificationState
    | HubTask
    | MediaSessionPayload
    | ClipboardPayload
    | FocusAssistPayload
    | SystemPerformancePayload;
  metadata?: Record<string, unknown>;
};

export type HubStoreState = {
  events: HubEvent[];
  mode: HubMode;
  tasks: HubTask[];
  notification?: NotificationState;
  music?: MusicState;
  clipboard?: ClipboardPayload;
  focus?: FocusAssistPayload;
  systemPerformance?: SystemPerformancePayload;
};

export type MusicState = {
  controllable?: boolean;
  supportedActions?: MediaSupportedActions;
  title: string;
  subtitle: string;
  time: string;
  progress: number;
};

export type NotificationState = {
  app: string;
  sender: string;
  message: string;
};

export type ShowcaseStep = {
  id: string;
  mode: HubMode;
  label: string;
  caption: string;
};
