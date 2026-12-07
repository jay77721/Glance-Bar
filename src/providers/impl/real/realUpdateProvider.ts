import { createProviderShell } from "../../core/providerShell";
import type { HubProvider } from "../../core/types";

export function createRealUpdateProvider(): HubProvider {
  return createProviderShell({
    metadata: {
      id: "real-update-provider",
      name: "Real Update Provider",
      kind: "ai",
      version: "1.0.0",
      mock: false,
    },
    capabilities: [{ id: "update", kind: "update", origin: "real", support: "unsupported" }],
    // Attach a native source here once update observation is supported.
    start() {},
    stop() {},
  });
}
