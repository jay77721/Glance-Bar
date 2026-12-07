import type {
  FocusAssistPayload,
  HubEvent,
  HubMode,
  HubStoreState,
  HubTask,
  SystemPerformancePayload,
} from "@/entities";

import { clampProgress, isFiniteNumber, snapshotHubEvent } from "../shared/lib/runtimeGuards";

const taskAccentMap: Record<string, HubTask["accent"]> = {
  music: "pink",
  ai: "blue",
  download: "green",
  notification: "cyan",
  media: "pink",
};

export function getActiveHubEvents(events: HubEvent[], now = Date.now()) {
  return events
    .filter(
      (event) =>
        isFiniteNumber(event.createdAt) &&
        (event.expiresAt === undefined ||
          (isFiniteNumber(event.expiresAt) && event.expiresAt > now)),
    )
    .sort((a, b) => b.createdAt - a.createdAt);
}

export function resolveHubMode(events: HubEvent[], now = Date.now()): HubMode {
  const activeEvents = getActiveHubEvents(events, now);

  if (activeEvents.length === 0) {
    return "idle";
  }

  if (activeEvents.some((event) => event.type === "notification")) {
    return "notification";
  }

  // Filter out non-task events (clipboard, focus, system are status events, not tasks)
  const taskEvents = activeEvents.filter(
    (event) =>
      event.type !== "notification" &&
      event.type !== "clipboard" &&
      event.type !== "focus" &&
      event.type !== "system",
  );

  if (taskEvents.length > 1) {
    return "multiTask";
  }

  const [event] = taskEvents;

  if (!event) {
    return "idle";
  }

  if (event.type === "ai") {
    return "aiProgress";
  }

  // Map "media" provider events to "music" mode (same display surface)
  if (event.type === "media") {
    return "music";
  }

  // clipboard, focus, system are status events — they don't change the hub mode
  if (event.type === "clipboard" || event.type === "focus" || event.type === "system") {
    return "idle";
  }

  return event.type;
}

function eventToTask(event: HubEvent): HubTask {
  const payload = event.payload && "title" in event.payload ? event.payload : undefined;
  const shouldDefaultProgress = event.type === "ai" || event.type === "download";
  const subtitle =
    payload && "subtitle" in payload ? (payload as { subtitle: string }).subtitle : "";

  return {
    id: event.id,
    type: event.type,
    title: payload?.title ?? event.type,
    subtitle,
    progress:
      event.progress === undefined
        ? shouldDefaultProgress
          ? 0
          : undefined
        : clampProgress(event.progress),
    accent: taskAccentMap[event.type] ?? "blue",
    source: event.origin ?? (event.source === "mock" ? "mock" : "system"),
    metadata: event.metadata ? { ...event.metadata } : undefined,
  };
}

export function createHubStoreState(events: HubEvent[], now = Date.now()): HubStoreState {
  const activeEvents = getActiveHubEvents(events, now).map(snapshotHubEvent);
  const mode = resolveHubMode(activeEvents, now);
  const tasks = activeEvents.filter((event) => event.type !== "notification").map(eventToTask);

  let notificationEvent: HubEvent | undefined;
  let musicEvent: HubEvent | undefined;
  let clipboardEvent: HubEvent | undefined;
  let focusEvent: HubEvent | undefined;
  let systemEvent: HubEvent | undefined;

  for (const event of activeEvents) {
    switch (event.type) {
      case "notification":
        notificationEvent ??= event;
        break;
      case "music":
        musicEvent ??= event;
        break;
      case "clipboard":
        clipboardEvent ??= event;
        break;
      case "focus":
        focusEvent ??= event;
        break;
      case "system":
        systemEvent ??= event;
        break;
    }
  }

  return {
    events: activeEvents,
    mode,
    tasks,
    notification:
      notificationEvent && notificationEvent.payload && "message" in notificationEvent.payload
        ? { ...notificationEvent.payload }
        : undefined,
    music:
      musicEvent && musicEvent.payload && "time" in musicEvent.payload
        ? { ...musicEvent.payload, progress: clampProgress(musicEvent.payload.progress) }
        : undefined,
    clipboard:
      clipboardEvent?.payload && "copiedAt" in clipboardEvent.payload
        ? { copiedAt: clipboardEvent.payload.copiedAt }
        : undefined,
    focus:
      focusEvent && focusEvent.payload && "active" in focusEvent.payload
        ? { ...(focusEvent.payload as FocusAssistPayload) }
        : undefined,
    systemPerformance:
      systemEvent && systemEvent.payload && "cpu" in systemEvent.payload
        ? { ...(systemEvent.payload as SystemPerformancePayload) }
        : undefined,
  };
}

export type HubEventBus = {
  getState(now?: number): HubStoreState;
  publishHubEvent(event: HubEvent): void;
  replaceHubEvents(events: HubEvent[]): void;
  clearHubEvents(): void;
  clearExpiredEvents(now?: number): void;
  subscribe(
    subscriber: (state: HubStoreState) => void,
    options?: { expireInRealTime?: boolean },
  ): () => void;
};

export function createHubEventBus(initialEvents: HubEvent[] = []): HubEventBus {
  let events = initialEvents.map(snapshotHubEvent);
  const subscribers = new Set<(state: HubStoreState) => void>();

  let liveSubscribers = 0;
  let expiryTimer: ReturnType<typeof setTimeout> | undefined;

  function scheduleExpiry(now: number) {
    // Compact storage on every live mutation, including a late payload that
    // has already expired before any subscriber sees it.
    events = getActiveHubEvents(events, now);
    clearTimeout(expiryTimer);
    const nextExpiry = events.reduce(
      (earliest, event) => Math.min(earliest, event.expiresAt ?? Infinity),
      Infinity,
    );
    if (Number.isFinite(nextExpiry)) {
      expiryTimer = setTimeout(notify, Math.min(nextExpiry - now, 2_147_483_647));
    }
  }

  function snapshot(now = Date.now()) {
    return createHubStoreState(events, now);
  }

  function deliver(subscriber: (state: HubStoreState) => void, state: HubStoreState) {
    try {
      subscriber(state);
    } catch {
      // Subscriber failures should not prevent unrelated listeners from receiving state.
    }
  }

  function notify() {
    const now = Date.now();
    if (liveSubscribers > 0) scheduleExpiry(now);
    const state = snapshot(now);
    subscribers.forEach((subscriber) => deliver(subscriber, state));
  }

  return {
    getState: snapshot,
    publishHubEvent(event: HubEvent) {
      events = [snapshotHubEvent(event), ...events.filter((item) => item.id !== event.id)];
      notify();
    },
    replaceHubEvents(nextEvents: HubEvent[]) {
      events = nextEvents.map(snapshotHubEvent);
      notify();
    },
    clearHubEvents() {
      events = [];
      notify();
    },
    clearExpiredEvents(now = Date.now()) {
      events = getActiveHubEvents(events, now);
      notify();
    },
    subscribe(subscriber, { expireInRealTime = false } = {}) {
      // Each registration owns its cleanup, even when callbacks are reused.
      const listener = (state: HubStoreState) => subscriber(state);
      subscribers.add(listener);
      const now = Date.now();
      if (expireInRealTime) {
        liveSubscribers++;
        scheduleExpiry(now);
      }
      deliver(listener, snapshot(now));
      return () => {
        if (subscribers.delete(listener) && expireInRealTime) {
          liveSubscribers--;
          if (liveSubscribers === 0) clearTimeout(expiryTimer);
        }
      };
    },
  };
}
