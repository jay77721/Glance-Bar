import type { HubEvent } from "@/entities";

import {
  onMediaSessionChanged,
  type MediaSessionChangedPayload,
} from "../../../runtime/system/systemMonitorRuntime";
import { loadTauriMediaSessionStatus, getTauriInvoke } from "../../../runtime/tauri/tauriRuntime";
import { MEDIA_DISPLAY_WINDOW_MS, formatMediaTime } from "../../../shared/lib/mediaTime";
import { createProviderShell } from "../../core/providerShell";
import type { HubProvider, HubProviderCapability, HubProviderMetadata } from "../../core/types";

const PROVIDER_ID = "real-media-session-provider";
const MEDIA_EVENT_ID = `${PROVIDER_ID}-media-observation`;
const POLL_FALLBACK_MS = 30_000;

function mediaPayloadToEvent(payload: MediaSessionChangedPayload): HubEvent {
  const createdAt = payload.checkedAt || Date.now();
  const expiresAt = payload.available ? createdAt + MEDIA_DISPLAY_WINDOW_MS : createdAt;

  return {
    id: MEDIA_EVENT_ID,
    type: "media",
    source: "media",
    origin: "system",
    createdAt,
    expiresAt,
    progress: payload.progress,
    payload: {
      available: payload.available,
      controllable: payload.controllable,
      supportedActions: payload.supportedActions,
      playbackStatus: payload.playbackStatus,
      progress: payload.progress,
      positionMs: payload.positionMs,
      durationMs: payload.durationMs,
      title: payload.title,
      artist: payload.artist,
    },
    metadata: {
      timeLabel: formatMediaTime(payload.positionMs, payload.durationMs),
      code: payload.code,
    },
  };
}

export function createRealMediaSessionProvider(): HubProvider {
  let unlisten: (() => void) | undefined;
  let listenerGeneration = 0;
  let lastPublishedCheckedAt: number | undefined;

  const metadata: HubProviderMetadata = {
    id: PROVIDER_ID,
    name: "Media Session Provider",
    kind: "media",
    version: "1.0.0",
    mock: false,
  };

  const capability: HubProviderCapability = {
    id: "media",
    kind: "media",
    origin: "real",
    support: getTauriInvoke() ? "preflight" : "unsupported",
  };

  return createProviderShell({
    metadata,
    capabilities: [capability],

    start(handle) {
      const generation = ++listenerGeneration;
      lastPublishedCheckedAt = undefined;
      capability.support = getTauriInvoke() ? "preflight" : "unsupported";

      const publishObservation = (
        payload: MediaSessionChangedPayload,
        source: "initial" | "event",
      ) => {
        if (generation !== listenerGeneration) {
          return;
        }
        if (
          lastPublishedCheckedAt !== undefined &&
          (source === "initial"
            ? payload.checkedAt <= lastPublishedCheckedAt
            : payload.checkedAt < lastPublishedCheckedAt)
        ) {
          return;
        }
        lastPublishedCheckedAt = payload.checkedAt;
        if (payload.code === "unsupported") {
          capability.support = "unsupported";
        } else if (payload.code !== "provider-failed" && payload.code !== "sta-timeout") {
          // An idle player registry still supports observation. A transient read
          // failure leaves the last confirmed capability in place.
          capability.support = "available";
        }
        handle.emit([mediaPayloadToEvent(payload)]);
      };

      async function subscribeAndRead() {
        try {
          const off = await onMediaSessionChanged((payload) =>
            publishObservation(payload, "event"),
          );
          if (generation !== listenerGeneration) {
            off();
            return;
          }
          unlisten = off;
          handle.markHealthy();
        } catch {
          if (generation !== listenerGeneration) return;
          handle.markDegraded();
        }

        // An exit or player switch during native registration is reflected in
        // this read. Events during the read win on equal or newer timestamps.
        const result = await loadTauriMediaSessionStatus();
        if (result.ok) publishObservation(result.status, "initial");
      }

      void subscribeAndRead();
    },

    stop() {
      listenerGeneration += 1;
      unlisten?.();
      unlisten = undefined;
    },
  });
}

// Re-export the polling fallback so consumers (tests, future stages)
// can drive the provider without the live Tauri bridge.
export const REAL_MEDIA_SESSION_FALLBACK_POLL_MS = POLL_FALLBACK_MS;
