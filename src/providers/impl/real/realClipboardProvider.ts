import type { HubEvent } from "@/entities";

import {
  onClipboardChanged,
  type ClipboardChangedPayload,
} from "../../../runtime/system/systemMonitorRuntime";
import { createProviderShell } from "../../core/providerShell";
import type { HubProvider, HubProviderCapability, HubProviderMetadata } from "../../core/types";

const PROVIDER_ID = "real-clipboard-provider";
const CLIPBOARD_DISPLAY_WINDOW_MS = 5_000;

function clipboardPayloadToEvent(payload: ClipboardChangedPayload): HubEvent {
  const createdAt = payload.copiedAt;

  return {
    id: `${PROVIDER_ID}-observation`,
    type: "clipboard",
    source: "clipboard",
    createdAt,
    expiresAt: createdAt + CLIPBOARD_DISPLAY_WINDOW_MS,
    payload: {
      copiedAt: payload.copiedAt,
    },
  };
}

export function createRealClipboardProvider(): HubProvider {
  let generation = 0;
  let unlisten: (() => void) | undefined;

  const metadata: HubProviderMetadata = {
    id: PROVIDER_ID,
    name: "Clipboard Provider",
    kind: "clipboard",
    version: "1.0.0",
    mock: false,
  };

  const capabilities: HubProviderCapability[] = [
    { id: "clipboard", kind: "clipboard", origin: "real", support: "available" },
  ];

  return createProviderShell({
    metadata,
    capabilities,

    start(handle) {
      const current = ++generation;
      let lastCopiedAt = 0;
      onClipboardChanged((payload) => {
        if (current === generation && payload.copiedAt > lastCopiedAt) {
          lastCopiedAt = payload.copiedAt;
          handle.emit([clipboardPayloadToEvent(payload)]);
        }
      })
        .then((detach) => {
          if (current === generation) unlisten = detach;
          else detach();
        })
        .catch(() => {
          if (current === generation) handle.markDegraded();
        });
    },

    stop() {
      generation++;
      unlisten?.();
      unlisten = undefined;
    },
  });
}
