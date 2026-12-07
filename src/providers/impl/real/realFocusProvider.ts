import type { HubEvent } from "@/entities";

import {
  getFocusAssistMonitorSupport,
  getFocusAssistState,
  onFocusAssistChanged,
  type FocusAssistState,
} from "../../../runtime/system/systemMonitorRuntime";
import { createProviderShell } from "../../core/providerShell";
import type { HubProvider, HubProviderCapability, HubProviderMetadata } from "../../core/types";

const PROVIDER_ID = "real-focus-provider";
const FOCUS_EVENT_ID = `${PROVIDER_ID}-focus-observation`;
export const FOCUS_COMPLETION_DISPLAY_WINDOW_MS = 8_000;

function focusPayloadToEvent(payload: FocusAssistState): HubEvent {
  const createdAt = payload.checkedAt || Date.now();

  return {
    id: FOCUS_EVENT_ID,
    type: "focus",
    source: "focus",
    origin: "system",
    createdAt,
    expiresAt:
      payload.code !== "available"
        ? createdAt
        : payload.active
          ? undefined
          : createdAt + FOCUS_COMPLETION_DISPLAY_WINDOW_MS,
    payload: {
      active: payload.active,
      profile: payload.profile,
      code: payload.code,
      controllable: payload.controllable,
      checkedAt: payload.checkedAt,
    },
    metadata: {
      code: payload.code,
      controllable: payload.controllable,
      checkedAt: payload.checkedAt,
    },
  };
}

export function createRealFocusProvider(): HubProvider {
  let unlisten: (() => void) | undefined;
  let listenerGeneration = 0;

  const metadata: HubProviderMetadata = {
    id: PROVIDER_ID,
    name: "Focus Assist Provider",
    kind: "focus",
    version: "1.0.0",
    mock: false,
  };

  const capability: HubProviderCapability = {
    id: "focus",
    kind: "focus",
    origin: "real",
    support: getFocusAssistMonitorSupport(),
  };

  return createProviderShell({
    metadata,
    capabilities: [capability],

    start(handle) {
      capability.support = getFocusAssistMonitorSupport();
      if (capability.support === "unsupported") return;

      const generation = ++listenerGeneration;
      let lastPublishedCheckedAt: number | undefined;
      let lastSession: "active" | "ended" | undefined;

      const publishObservation = (state: FocusAssistState, source: "initial" | "event") => {
        if (generation !== listenerGeneration) return;
        if (
          lastPublishedCheckedAt !== undefined &&
          (source === "initial"
            ? state.checkedAt <= lastPublishedCheckedAt
            : state.checkedAt < lastPublishedCheckedAt)
        ) {
          return;
        }
        lastPublishedCheckedAt = state.checkedAt;

        if (state.code !== "available") {
          if (state.code === "unsupported") {
            capability.support = "unsupported";
            if (unlisten) handle.markHealthy();
          } else {
            handle.markDegraded();
          }
          if (lastSession !== undefined) {
            lastSession = undefined;
            handle.emit([focusPayloadToEvent(state)]);
          }
          return;
        }

        capability.support = "available";
        if (unlisten) handle.markHealthy();
        // A quiet-mode completion requires an active session observed in
        // this lifecycle. Idle capability discovery is silent.
        if (!state.active && lastSession !== "active") return;
        lastSession = state.active ? "active" : "ended";
        handle.emit([focusPayloadToEvent(state)]);
      };

      async function subscribeAndRead() {
        try {
          const off = await onFocusAssistChanged((state) => publishObservation(state, "event"));
          if (generation !== listenerGeneration) {
            off();
            return;
          }
          unlisten = off;
        } catch {
          if (generation !== listenerGeneration) return;
          handle.markDegraded();
        }

        const state = await getFocusAssistState();
        if (generation !== listenerGeneration) return;
        if (state) publishObservation(state, "initial");
        else handle.markDegraded();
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
