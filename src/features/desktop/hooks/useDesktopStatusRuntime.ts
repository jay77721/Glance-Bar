import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import type {
  DesktopStatusKind,
  DesktopStatusState,
  HubEvent,
  HubStoreState,
  SystemPerformanceMetric,
  SystemPerformanceSourceQuality,
} from "@/entities";
import {
  createDesktopResidentState,
  DESKTOP_STATUS_TEMPLATE_ORDER,
} from "@/entities/status/config";
import type { ProviderManager } from "@/providers";
import type { ProviderRegistryRecord } from "@/providers";
import { projectPrivacySafeDiagnosticEvents } from "@/providers";
import { DESKTOP_STATUS_PREFERRED_WINDOW_MS } from "@/runtime/scheduler/schedulerService";
import { aggregateDesktopStatusInput } from "@/state/desktopStatusAggregation";
import { isPreferenceActive } from "@/state/desktopStatusScheduler";

import {
  defaultDesktopRuntimeDependencies,
  type DesktopRuntimeDependencies,
} from "./desktopRuntimeDependencies";

export type DesktopCard =
  DesktopStatusState | { kind: Exclude<DesktopStatusKind, "resident">; unobserved: true };

export type UseDesktopStatusRuntimeResult = {
  resolvedState: DesktopCard;
  activeKinds: DesktopStatusKind[];
  activeStatusKind: DesktopStatusKind | null;
  preferredUntil: number | undefined;
  setActiveStatusKind: (kind: DesktopStatusKind | null) => void;
  setPreferredUntil: (until: number | undefined) => void;
  refreshRuntime: () => Promise<void>;
  preferredWindowMs: number;
  providerManager: ProviderManager | undefined;
  providerRecords: ProviderRegistryRecord[];
  /** Active event snapshots used only for privacy-safe diagnostics projection. */
  diagnosticEvents: HubEvent[];
};

/**
 * Runs the desktop status runtime: event bus + provider manager + scheduler.
 *
 * The optional `dependencies` parameter is an injection seam (see
 * `desktopRuntimeDependencies.ts`): production callers omit it and get the
 * real constructors; tests pass fakes so the hook can be exercised without
 * wiring up Tauri-backed providers. The third argument is backward-compatible
 * — existing two-argument callers are unaffected.
 */
export function useDesktopStatusRuntime(
  metrics: SystemPerformanceMetric[],
  systemPerformanceSourceQuality: SystemPerformanceSourceQuality,
  dependencies: DesktopRuntimeDependencies = defaultDesktopRuntimeDependencies,
): UseDesktopStatusRuntimeResult {
  // Lazy useState initializers (not `useRef(factory())`, which would invoke
  // the factories on every render and discard the result) hold the runtime
  // objects for the lifetime of the hook instance, exactly once each. They
  // come from the injected factories so tests can substitute fakes.
  const [bus] = useState(() => dependencies.createEventBus());
  const [scheduler] = useState(() => dependencies.createSchedulerService());
  const [manager] = useState(() =>
    dependencies.createProviderManager(bus, {
      realProviders: true,
      mockProviders: false,
    }),
  );

  const [hubState, setHubState] = useState<HubStoreState>({
    events: [],
    mode: "idle",
    tasks: [],
  });
  const [activeStatusKind, setActiveStatusKind] = useState<DesktopStatusKind | null>(null);
  const [preferredUntil, setPreferredUntil] = useState<number | undefined>(undefined);
  const [scheduledKind, setScheduledKind] = useState<DesktopStatusKind>("resident");
  const [diagnosticEvents, setDiagnosticEvents] = useState<HubEvent[]>([]);

  const [providerRecords, setProviderRecords] = useState<ProviderRegistryRecord[]>(() =>
    manager.registry.list(),
  );
  const refreshProviderRecords = useCallback(() => {
    setProviderRecords(manager.registry.list());
  }, [manager]);

  const recordDiagnosticEvents = useCallback((events: HubEvent[]) => {
    const safeEvents = projectPrivacySafeDiagnosticEvents(events);
    if (safeEvents.length === 0) {
      return;
    }

    setDiagnosticEvents((previous) => {
      const byId = new Map(previous.map((event) => [event.id, event]));
      safeEvents.forEach((event) => byId.set(event.id, event));
      return [...byId.values()].sort((a, b) => b.createdAt - a.createdAt).slice(0, 64);
    });
  }, []);

  useEffect(() => {
    const unsubscribeBus = bus.subscribe(
      (busState) => {
        // Provider health can change asynchronously (for example when a native
        // listener registration fails), so refresh the registry snapshot on the
        // same event boundary that drives the UI. This keeps diagnostics and the
        // provider status panel aligned with the latest observation.
        refreshProviderRecords();
        recordDiagnosticEvents(busState.events);
        setHubState(busState);
      },
      { expireInRealTime: true },
    );

    const unsubscribeScheduler = scheduler.subscribe((decision) => {
      setScheduledKind(decision.kind);
    });

    manager.start();
    scheduler.start();
    refreshProviderRecords();

    return () => {
      manager.stop();
      scheduler.stop();
      refreshProviderRecords();
      unsubscribeBus();
      unsubscribeScheduler();
    };
  }, [bus, manager, recordDiagnosticEvents, refreshProviderRecords, scheduler]);

  useEffect(() => {
    // markDegraded() is intentionally local to a provider shell and may not
    // produce an event. A low-frequency registry refresh keeps diagnostics
    // honest for async listener failures without adding another poller.
    const timer = window.setInterval(refreshProviderRecords, 1_000);
    return () => window.clearInterval(timer);
  }, [refreshProviderRecords]);

  const { i18n } = useTranslation();
  const aggregatedStatus = useMemo(
    () =>
      aggregateDesktopStatusInput({
        hubState,
        availableKinds: DESKTOP_STATUS_TEMPLATE_ORDER,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- aggregation reads i18n when it builds card labels
    [hubState, i18n.resolvedLanguage],
  );

  useEffect(() => {
    scheduler.updateKinds(aggregatedStatus.activeKinds, aggregatedStatus.availableKinds ?? []);
  }, [aggregatedStatus, scheduler]);

  useEffect(() => {
    if (activeStatusKind && preferredUntil !== undefined) {
      scheduler.setPreferred(activeStatusKind, preferredUntil);
    } else {
      scheduler.clearPreferred();
    }
  }, [activeStatusKind, preferredUntil, scheduler]);

  // An explicitly selected guest can outlive its observation. Keep that card
  // available without falling back to the illustrative showcase template.
  const observedState = aggregatedStatus.states?.[scheduledKind];
  const resolvedState: DesktopCard =
    observedState ??
    (scheduledKind === "resident"
      ? {
          ...createDesktopResidentState(metrics),
          sourceStatus: { quality: systemPerformanceSourceQuality },
        }
      : { kind: scheduledKind, unobserved: true });

  useEffect(() => {
    if (preferredUntil === undefined) {
      return;
    }

    if (!isPreferenceActive(preferredUntil, Date.now())) {
      setPreferredUntil(undefined);
      setActiveStatusKind(null);
      return;
    }

    const timer = window.setTimeout(
      () => {
        setPreferredUntil(undefined);
        setActiveStatusKind(null);
      },
      Math.max(0, preferredUntil - Date.now()),
    );

    return () => window.clearTimeout(timer);
  }, [preferredUntil, setPreferredUntil, setActiveStatusKind]);

  const refreshRuntime = useCallback(async () => {
    refreshProviderRecords();
  }, [refreshProviderRecords]);

  return {
    resolvedState,
    activeKinds: aggregatedStatus.activeKinds,
    activeStatusKind,
    preferredUntil,
    setActiveStatusKind,
    setPreferredUntil,
    refreshRuntime,
    preferredWindowMs: DESKTOP_STATUS_PREFERRED_WINDOW_MS,
    providerManager: manager,
    providerRecords,
    diagnosticEvents,
  };
}
