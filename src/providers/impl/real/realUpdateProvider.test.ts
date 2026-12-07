import { expect, it, vi } from "vitest";

import { createRealUpdateProvider } from "./realUpdateProvider";

it("reports unsupported without publishing simulated updates over a work session", () => {
  vi.useFakeTimers();
  const provider = createRealUpdateProvider();
  const listener = vi.fn();
  const unsubscribe = provider.subscribe(listener);
  try {
    expect(provider.capabilities).toEqual([
      { id: "update", kind: "update", origin: "real", support: "unsupported" },
    ]);
    provider.start();
    provider.start();
    vi.advanceTimersByTime(3_600_000);
    expect(listener).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    provider.stop();
    unsubscribe();
    vi.useRealTimers();
  }
});
