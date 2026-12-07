import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useDesktopStatusRuntime } from "./useDesktopStatusRuntime";
import { createHubEventBus } from "@/state/hubState";
import type { HubEventBus } from "@/state/hubState";
import { createSchedulerService } from "@/runtime/scheduler/schedulerService";
import { defaultDesktopRuntimeDependencies } from "./desktopRuntimeDependencies";
import type { DesktopRuntimeDependencies } from "./desktopRuntimeDependencies";
import type { ProviderManager } from "@/providers";
import type { ProviderRegistryRecord } from "@/providers";
import { DESKTOP_STATUS_TEMPLATE_ORDER } from "@/entities/status/config";
import { mockMetrics } from "@/shared/test-util/fixtures";
import type { HubEvent, SystemPerformanceMetric } from "@/entities";

// We don't want the real ProviderManager wiring up Tauri listeners in
// jsdom — the Tauri `listen()` function isn't available, the
// onClipboardChanged / onFocusAssistChanged / onMediaSessionChanged
// bridges all return rejected promises, and we don't want real timers
// or intervals to leak between tests. Mock the entire runtime surface.
vi.mock("@/runtime/tauri/tauriRuntime", () => ({
  getTauriInvoke: vi.fn(() => undefined),
  loadTauriMediaSessionStatus: vi.fn().mockResolvedValue({
    ok: false,
    diagnostic: { code: "unavailable", message: "no Tauri" },
  }),
  loadSystemPerformanceStatus: vi.fn().mockResolvedValue({
    metrics: [],
    diagnostic: { quality: "unavailable", code: "unavailable", source: "mock" },
  }),
}));

vi.mock("@/runtime/system/systemMonitorRuntime", () => ({
  onClipboardChanged: vi.fn(() => Promise.resolve(() => undefined)),
  onFocusAssistChanged: vi.fn(() => Promise.resolve(() => undefined)),
  onMediaSessionChanged: vi.fn(() => Promise.resolve(() => undefined)),
  onNotificationsChanged: vi.fn(() => Promise.resolve(() => undefined)),
  onDownloadChanged: vi.fn(() => Promise.resolve(() => undefined)),
  getFocusAssistState: vi.fn(() => Promise.resolve(undefined)),
  getFocusAssistMonitorSupport: vi.fn(() => "unsupported"),
  getNotificationsSummary: vi.fn(() => Promise.resolve(undefined)),
  getDownloadMonitorSupport: vi.fn(() => "unsupported"),
  loadDownloadState: vi.fn(() => Promise.resolve(undefined)),
}));

const baseMetrics: SystemPerformanceMetric[] = mockMetrics();

beforeEach(() => {
  vi.useFakeTimers();
  // Set a deterministic "now" so the alternation math is reproducible.
  vi.setSystemTime(new Date("2026-06-12T16:00:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("useDesktopStatusRuntime", () => {
  it("returns a resident resolved state when no providers are emitting", () => {
    const { result } = renderHook(() => useDesktopStatusRuntime(baseMetrics, "fallback"));

    // mockProviders: false in the hook → no mock events → no active kinds →
    // scheduler falls back to the default "resident" kind.
    expect(result.current.activeKinds).toEqual([]);
    expect(result.current.resolvedState.kind).toBe("resident");
  });

  it("exposes the preferred window constant via the result", () => {
    const { result } = renderHook(() => useDesktopStatusRuntime(baseMetrics, "fallback"));

    // 20_000 ms per desktopStatusScheduler — keep this in sync if it changes.
    expect(result.current.preferredWindowMs).toBe(20_000);
  });

  it("clears the preferred kind when setPreferredUntil + setActiveStatusKind are reset", () => {
    const { result } = renderHook(() => useDesktopStatusRuntime(baseMetrics, "fallback"));

    act(() => {
      result.current.setActiveStatusKind("media");
      result.current.setPreferredUntil(Date.now() + 5_000);
    });

    expect(result.current.activeStatusKind).toBe("media");
    expect(result.current.preferredUntil).toBeGreaterThan(Date.now());

    act(() => {
      result.current.setActiveStatusKind(null);
      result.current.setPreferredUntil(undefined);
    });

    expect(result.current.activeStatusKind).toBeNull();
    expect(result.current.preferredUntil).toBeUndefined();
  });

  it("returns stable setter identities across renders", () => {
    const { result, rerender } = renderHook(() => useDesktopStatusRuntime(baseMetrics, "fallback"));

    const firstSetters = {
      setActiveStatusKind: result.current.setActiveStatusKind,
      setPreferredUntil: result.current.setPreferredUntil,
    };

    rerender();

    expect(result.current.setActiveStatusKind).toBe(firstSetters.setActiveStatusKind);
    expect(result.current.setPreferredUntil).toBe(firstSetters.setPreferredUntil);
  });

  it("uses injected dependencies instead of constructing real core objects", () => {
    const createEventBus = vi.fn((): HubEventBus => createHubEventBus());
    const createManager = vi.fn(
      (): ProviderManager =>
        ({
          registry: {
            list: vi.fn(() => []),
          },
          start: vi.fn(),
          stop: vi.fn(),
          listProviderIds: vi.fn(() => []),
        }) as unknown as ProviderManager,
    );
    const createScheduler = vi.fn(() => createSchedulerService());
    const dependencies: DesktopRuntimeDependencies = {
      createEventBus,
      createProviderManager: createManager,
      createSchedulerService: createScheduler,
    };

    const { result } = renderHook(() =>
      useDesktopStatusRuntime(baseMetrics, "fallback", dependencies),
    );

    // Every factory is consulted exactly once, and the fake manager — not a
    // real one with Tauri-backed providers — is what the hook exposes.
    expect(createEventBus).toHaveBeenCalledTimes(1);
    expect(createManager).toHaveBeenCalledTimes(1);
    expect(createScheduler).toHaveBeenCalledTimes(1);
    expect(createManager).toHaveBeenCalledWith(createEventBus.mock.results[0]?.value, {
      realProviders: true,
      mockProviders: false,
    });
    expect(result.current.providerManager).toBe(createManager.mock.results[0]?.value);
    expect(result.current.providerRecords).toEqual([]);
    // With the fake manager publishing nothing, the resolver still produces a
    // valid kind — proving the hook renders end-to-end on injected fakes.
    expect(DESKTOP_STATUS_TEMPLATE_ORDER).toContain(result.current.resolvedState.kind);
  });

  it("defaults to the real production dependencies when none are injected", () => {
    const { result } = renderHook(() => useDesktopStatusRuntime(baseMetrics, "fallback"));

    // The real manager registers Tauri-backed providers; the fake-path factories
    // above must not leak into the default path.
    expect(result.current.providerManager).toBeDefined();
    const productionRecords = result.current.providerManager?.registry.list() ?? [];
    expect(productionRecords.length).toBeGreaterThan(0);
    expect(productionRecords.every((record) => record.metadata.mock === false)).toBe(true);
    expect(defaultDesktopRuntimeDependencies.createEventBus).toBeTypeOf("function");
  });

  it("refreshes provider snapshots when a provider event changes health", async () => {
    let records: ProviderRegistryRecord[] = [
      {
        id: "real-download-provider",
        name: "Real Download Provider",
        kind: "download",
        metadata: {
          id: "real-download-provider",
          name: "Real Download Provider",
          kind: "download",
          version: "1.0.0",
          mock: false,
        },
        capabilities: [{ id: "download", kind: "download", origin: "real", support: "available" }],
        status: { lifecycle: "Publishing", health: "Healthy" },
        registrationOrder: 0,
      },
    ];
    const dependencies: DesktopRuntimeDependencies = {
      createEventBus: () => {
        return createHubEventBus();
      },
      createProviderManager: (eventBus) =>
        ({
          registry: { list: vi.fn(() => records) },
          start: vi.fn(() => {
            records = records.map((record) => ({
              ...record,
              status: { ...record.status, health: "Degraded" },
            }));
            eventBus.publishHubEvent({
              id: "download-observation",
              type: "download",
              source: "download",
              createdAt: Date.now(),
            });
          }),
          stop: vi.fn(),
          listProviderIds: vi.fn(() => records.map((record) => record.id)),
        }) as unknown as ProviderManager,
      createSchedulerService: () => createSchedulerService(),
    };

    const { result } = renderHook(() =>
      useDesktopStatusRuntime(baseMetrics, "fallback", dependencies),
    );
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.providerRecords[0]?.status.health).toBe("Degraded");
  });

  it("retains only sanitized diagnostic observations after display events expire", async () => {
    let bus!: HubEventBus;
    const legacyNotice = {
      text: "private clipboard value",
      sourceApp: "Private App",
      copiedAt: Date.now(),
    };
    const event: HubEvent = {
      id: "clipboard-observation",
      type: "clipboard",
      source: "clipboard",
      createdAt: Date.now(),
      expiresAt: Date.now() + 100,
      payload: legacyNotice,
      metadata: { code: "provider-failed", checkedAt: Date.now() },
    };
    const dependencies: DesktopRuntimeDependencies = {
      createEventBus: () => {
        bus = createHubEventBus();
        return bus;
      },
      createProviderManager: (eventBus) =>
        ({
          registry: { list: vi.fn(() => []) },
          start: vi.fn(() => eventBus.publishHubEvent(event)),
          stop: vi.fn(),
          listProviderIds: vi.fn(() => []),
        }) as unknown as ProviderManager,
      createSchedulerService: () => createSchedulerService(),
    };

    const { result } = renderHook(() =>
      useDesktopStatusRuntime(baseMetrics, "fallback", dependencies),
    );
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.diagnosticEvents).toHaveLength(1);
    expect(result.current.diagnosticEvents[0]?.payload).toBeUndefined();
    expect(JSON.stringify(result.current.diagnosticEvents)).not.toContain("private clipboard");

    act(() => {
      vi.advanceTimersByTime(100);
    });

    expect(result.current.diagnosticEvents).toHaveLength(1);
    expect(bus.getState(event.createdAt).events).toHaveLength(0);
    expect(result.current.diagnosticEvents[0]?.metadata).toEqual({
      code: "provider-failed",
      checkedAt: event.createdAt,
    });
  });

  it("refreshes asynchronous provider health changes even without a hub event", () => {
    let health: "Healthy" | "Degraded" = "Healthy";
    const record: ProviderRegistryRecord = {
      id: "real-media-provider",
      name: "Real Media Provider",
      kind: "media",
      metadata: {
        id: "real-media-provider",
        name: "Real Media Provider",
        kind: "media",
        version: "1.0.0",
        mock: false,
      },
      capabilities: [{ id: "media", kind: "media", origin: "real", support: "available" }],
      status: { lifecycle: "Publishing", health: "Healthy" },
      registrationOrder: 0,
    };
    const dependencies: DesktopRuntimeDependencies = {
      createEventBus: () => createHubEventBus(),
      createProviderManager: () =>
        ({
          registry: {
            list: vi.fn(() => [{ ...record, status: { ...record.status, health } }]),
          },
          start: vi.fn(() => {
            window.setTimeout(() => {
              health = "Degraded";
            }, 50);
          }),
          stop: vi.fn(),
          listProviderIds: vi.fn(() => [record.id]),
        }) as unknown as ProviderManager,
      createSchedulerService: () => createSchedulerService(),
    };

    const { result } = renderHook(() =>
      useDesktopStatusRuntime(baseMetrics, "fallback", dependencies),
    );
    expect(result.current.providerRecords[0]?.status.health).toBe("Healthy");

    act(() => {
      vi.advanceTimersByTime(50);
    });
    expect(result.current.providerRecords[0]?.status.health).toBe("Healthy");

    act(() => {
      vi.advanceTimersByTime(950);
    });
    expect(result.current.providerRecords[0]?.status.health).toBe("Degraded");
  });

  it("clears expired system observations instead of retaining sticky metrics", async () => {
    let bus!: HubEventBus;
    const systemEvent: HubEvent = {
      id: "system-observation",
      type: "system",
      source: "system",
      origin: "system",
      createdAt: Date.now(),
      expiresAt: Date.now() + 100,
      payload: {
        cpu: 91,
        memory: 82,
        downloadSpeed: 3_000,
        uploadSpeed: 1_000,
        quality: "live",
        code: "available",
        checkedAt: Date.now(),
      },
    };
    const dependencies: DesktopRuntimeDependencies = {
      createEventBus: () => {
        bus = createHubEventBus();
        return bus;
      },
      createProviderManager: (eventBus) =>
        ({
          registry: { list: vi.fn(() => []) },
          start: vi.fn(() => eventBus.publishHubEvent(systemEvent)),
          stop: vi.fn(),
          listProviderIds: vi.fn(() => []),
        }) as unknown as ProviderManager,
      createSchedulerService: () => createSchedulerService(),
    };

    const { result } = renderHook(() =>
      useDesktopStatusRuntime(baseMetrics, "fallback", dependencies),
    );
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.resolvedState.kind).toBe("resident");
    expect(result.current.resolvedState.sourceStatus?.quality).toBe("live");
    expect(result.current.resolvedState.metrics.find((metric) => metric.id === "cpu")?.value).toBe(
      91,
    );

    act(() => {
      vi.advanceTimersByTime(100);
    });

    expect(result.current.resolvedState.sourceStatus?.quality).toBe("fallback");
    expect(result.current.resolvedState.metrics.find((metric) => metric.id === "cpu")?.value).toBe(
      baseMetrics.find((metric) => metric.id === "cpu")?.value,
    );
  });
});
