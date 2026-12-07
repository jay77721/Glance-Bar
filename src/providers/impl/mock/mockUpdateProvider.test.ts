import { expect, it, vi } from "vitest";

import type { HubEvent } from "@/entities/status";

import { createMockUpdateProvider } from "./mockUpdateProvider";

it("replays a single mock update through checking, downloading, installing and idle", () => {
  vi.useFakeTimers();
  const provider = createMockUpdateProvider();
  const events: HubEvent[] = [];
  const unsubscribe = provider.subscribe((batch) => events.push(...batch));
  try {
    provider.start();
    vi.advanceTimersByTime(24_000);
    expect(provider.metadata.mock).toBe(true);
    expect(events.map((event) => event.metadata?.state)).toEqual([
      "checking",
      ...Array(10).fill("downloading"),
      "installing",
      "idle",
    ]);
    expect(events.map((event) => event.progress)).toEqual([
      0, 0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 0,
    ]);
    expect(new Set(events.map((event) => event.id)).size).toBe(1);
    provider.stop();
    vi.advanceTimersByTime(2_000);
    expect(events).toHaveLength(13);
  } finally {
    provider.stop();
    unsubscribe();
    vi.useRealTimers();
  }
});
