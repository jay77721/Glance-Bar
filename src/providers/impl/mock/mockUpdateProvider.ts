import type { HubProvider, MockProviderOptions } from "@/entities/provider";

import {
  createMockCapabilities,
  createMockMetadata,
  createTickingProvider,
  resolveNow,
} from "./shared";

const steps = [
  { state: "checking", progress: 0 },
  ...Array.from({ length: 10 }, (_, index) => ({ state: "downloading", progress: index * 10 })),
  { state: "installing", progress: 100 },
  { state: "idle", progress: 0 },
];

export function createMockUpdateProvider(options: MockProviderOptions = {}): HubProvider {
  return createTickingProvider({
    metadata: createMockMetadata("update", "Mock Update Provider"),
    capabilities: createMockCapabilities("update"),
    tickMs: 2_000,
    baseNow: resolveNow(options),
    buildEvent(tick, createdAt) {
      const { state, progress } = steps[tick % steps.length]!;
      return {
        id: "mock-system-update",
        type: "ai",
        source: "ai",
        createdAt,
        progress,
        payload: {
          id: "mock-system-update",
          type: "ai",
          title: "System update",
          subtitle: state,
          progress,
          accent: "blue",
        },
        metadata: { state },
      };
    },
  });
}
