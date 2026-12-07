import { describe, it, vi, beforeEach, afterEach } from "vitest";

// Hoist: shared by both the mock factory and the test body so
// `vi.mock` can reference the same spy as the test assertions.
const { listenMock } = vi.hoisted(() => ({
  listenMock: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: listenMock,
}));

// Imports must come AFTER vi.mock so they pick up the mocked module.
import {
  CLIPBOARD_CHANGED_EVENT,
  DOWNLOAD_CHANGED_EVENT,
  FOCUS_ASSIST_CHANGED_EVENT,
  MEDIA_SESSION_CHANGED_EVENT,
  NOTIFICATIONS_CHANGED_EVENT,
  getFocusAssistState,
  getFocusAssistMonitorSupport,
  getNotificationSummary,
  getDownloadMonitorSupport,
  loadDownloadState,
  onClipboardChanged,
  onDownloadChanged,
  onFocusAssistChanged,
  onMediaSessionChanged,
  onNotificationsChanged,
  parseDownloadChangedPayload,
  parseFocusAssistState,
  parseMediaSessionChangedPayload,
  type ClipboardChangedPayload,
  type DownloadChangedPayload,
  type FocusAssistState,
  type MediaSessionChangedPayload,
  type NotificationSummary,
} from "./systemMonitorRuntime";
import type { TauriInvoke } from "../tauri/tauriRuntime";

/**
 * Configure listenMock to capture the registered handler and return a
 * spy for the unlisten function. Tests use `fire(payload)` to simulate
 * a native event being emitted.
 */
function captureListen(): {
  unlisten: ReturnType<typeof vi.fn>;
  fire: (payload: unknown) => void;
} {
  const unlisten = vi.fn();
  let captured: ((event: { payload: unknown }) => void) | undefined;

  listenMock.mockImplementation(
    async (_event: string, handler: (event: { payload: unknown }) => void) => {
      captured = handler;
      return unlisten;
    },
  );

  return {
    unlisten,
    fire(payload: unknown) {
      if (!captured) {
        throw new Error("listen handler was not registered");
      }
      captured({ payload });
    },
  };
}

describe("systemMonitorRuntime.test", () => {
  beforeEach(() => {
    listenMock.mockReset();
  });

  // ── Event-name constants ─────────────────────────────────────

  it("exports the four status-center event names", () => {
    assert.equal(CLIPBOARD_CHANGED_EVENT, "status-center://clipboard-changed");
    assert.equal(FOCUS_ASSIST_CHANGED_EVENT, "status-center://focus-assist-changed");
    assert.equal(MEDIA_SESSION_CHANGED_EVENT, "status-center://media-session-changed");
    assert.equal(NOTIFICATIONS_CHANGED_EVENT, "status-center://notifications-changed");
  });

  // ── onClipboardChanged ───────────────────────────────────────

  describe("onClipboardChanged", () => {
    it("returns a Promise<UnlistenFn>", async () => {
      const { unlisten } = captureListen();

      const result = onClipboardChanged(() => {});

      assert.equal(result instanceof Promise, true);
      const fn = await result;
      assert.equal(fn, unlisten);
    });

    it("subscribes to the clipboard-changed event name", async () => {
      captureListen();
      await onClipboardChanged(() => {});

      assert.equal(listenMock.mock.calls.length, 1);
      assert.equal(listenMock.mock.calls[0]?.[0], CLIPBOARD_CHANGED_EVENT);
    });

    it("forwards the event payload to the handler", async () => {
      const { fire } = captureListen();
      const received: ClipboardChangedPayload[] = [];
      await onClipboardChanged((content) => received.push(content));

      const payload: ClipboardChangedPayload = { copiedAt: Date.now() };
      fire(payload);

      assert.equal(received.length, 1);
      assert.deepEqual(received[0], payload);
    });

    it("projects legacy payloads to the timestamp and ignores malformed notices", async () => {
      const { fire } = captureListen();
      const received: ClipboardChangedPayload[] = [];
      await onClipboardChanged((notice) => received.push(notice));

      fire({ text: "private clipboard text", sourceApp: "Browser", copiedAt: 12345 });
      for (const invalid of [
        null,
        {},
        { copiedAt: -1 },
        { copiedAt: "12345" },
        { copiedAt: NaN },
      ]) {
        fire(invalid);
      }
      assert.deepEqual(received, [{ copiedAt: 12345 }]);
    });

    it("returns the unlisten function for cleanup", async () => {
      const { unlisten } = captureListen();

      const unlistenFn = await onClipboardChanged(() => {});

      assert.equal(typeof unlistenFn, "function");
      unlistenFn();
      assert.equal(unlisten.mock.calls.length, 1);
    });

    it("propagates rejection when Tauri listen fails (no graceful fallback)", async () => {
      listenMock.mockRejectedValue(new Error("not in tauri environment"));

      let rejected = false;
      try {
        await onClipboardChanged(() => {});
      } catch {
        rejected = true;
      }
      assert.equal(rejected, true);
    });
  });

  // ── onFocusAssistChanged ─────────────────────────────────────

  describe("onFocusAssistChanged", () => {
    it("returns a Promise<UnlistenFn>", async () => {
      const { unlisten } = captureListen();

      const unlistenFn = await onFocusAssistChanged(() => {});

      assert.equal(unlistenFn, unlisten);
    });

    it("subscribes to the focus-assist event name", async () => {
      captureListen();
      await onFocusAssistChanged(() => {});

      assert.equal(listenMock.mock.calls[0]?.[0], FOCUS_ASSIST_CHANGED_EVENT);
    });

    it("forwards an active focus-assist payload to the handler", async () => {
      const { fire } = captureListen();
      const received: FocusAssistState[] = [];
      await onFocusAssistChanged((state) => received.push(state));

      const payload: FocusAssistState = {
        active: true,
        profile: "alarms-only",
        code: "available",
        controllable: true,
        checkedAt: 1_780_743_600_000,
      };
      fire(payload);

      assert.equal(received.length, 1);
      assert.deepEqual(received[0], payload);
    });

    it("forwards an inactive focus-assist payload to the handler", async () => {
      const { fire } = captureListen();
      const received: FocusAssistState[] = [];
      await onFocusAssistChanged((state) => received.push(state));

      fire({
        active: false,
        profile: "off",
        code: "available",
        controllable: true,
        checkedAt: 0,
      });

      const first = received[0];
      if (!first) {
        throw new Error("expected payload to be forwarded");
      }
      assert.equal(first.active, false);
      assert.equal(first.profile, "off");
      assert.equal(first.checkedAt, 0);
    });

    it("drops malformed or contradictory focus-assist events", async () => {
      const { fire } = captureListen();
      const received: FocusAssistState[] = [];
      await onFocusAssistChanged((state) => received.push(state));

      fire({
        active: true,
        profile: "off",
        code: "unsupported",
        controllable: false,
        checkedAt: 1,
      });
      fire({ active: false, profile: "off", code: "unknown", controllable: false, checkedAt: 2 });
      fire({
        active: false,
        profile: "off",
        code: "unsupported",
        controllable: false,
        checkedAt: 3,
      });

      assert.equal(received.length, 1);
      assert.equal(received[0]?.code, "unsupported");
    });

    it("returns the unlisten function for cleanup", async () => {
      const { unlisten } = captureListen();

      const unlistenFn = await onFocusAssistChanged(() => {});

      assert.equal(typeof unlistenFn, "function");
      unlistenFn();
      assert.equal(unlisten.mock.calls.length, 1);
    });

    it("propagates rejection when Tauri listen fails", async () => {
      listenMock.mockRejectedValue(new Error("not in tauri environment"));

      let rejected = false;
      try {
        await onFocusAssistChanged(() => {});
      } catch {
        rejected = true;
      }
      assert.equal(rejected, true);
    });
  });

  // ── onMediaSessionChanged ────────────────────────────────────

  describe("onMediaSessionChanged", () => {
    it("returns a Promise<UnlistenFn>", async () => {
      const { unlisten } = captureListen();

      const unlistenFn = await onMediaSessionChanged(() => {});

      assert.equal(unlistenFn, unlisten);
    });

    it("subscribes to the media-session event name", async () => {
      captureListen();
      await onMediaSessionChanged(() => {});

      assert.equal(listenMock.mock.calls[0]?.[0], MEDIA_SESSION_CHANGED_EVENT);
    });

    it("forwards a playing payload to the handler", async () => {
      const { fire } = captureListen();
      const received: MediaSessionChangedPayload[] = [];
      await onMediaSessionChanged((status) => received.push(status));

      const payload: MediaSessionChangedPayload = {
        available: true,
        playbackStatus: "playing",
        progress: 42,
        positionMs: 65_000,
        durationMs: 195_000,
        title: "Track",
        artist: "Artist",
        code: "available",
        checkedAt: 1_780_743_600_000,
      };
      fire(payload);

      assert.equal(received.length, 1);
      assert.deepEqual(received[0], payload);
    });

    it("forwards an unavailable payload without optional fields", async () => {
      const { fire } = captureListen();
      const received: MediaSessionChangedPayload[] = [];
      await onMediaSessionChanged((status) => received.push(status));

      const payload: MediaSessionChangedPayload = {
        available: false,
        playbackStatus: "unavailable",
        progress: 0,
        code: "provider-failed",
        checkedAt: 1_780_743_600_000,
      };
      fire(payload);

      const first = received[0];
      if (!first) {
        throw new Error("expected payload to be forwarded");
      }
      assert.equal(first.available, false);
      assert.equal(first.playbackStatus, "unavailable");
      assert.equal(first.title, undefined);
      assert.equal(first.positionMs, undefined);
    });

    it("forwards a paused payload to the handler", async () => {
      const { fire } = captureListen();
      const received: MediaSessionChangedPayload[] = [];
      await onMediaSessionChanged((status) => received.push(status));

      fire({
        available: true,
        playbackStatus: "paused",
        progress: 50,
        code: "available",
        checkedAt: 1_780_743_600_000,
      });

      const first = received[0];
      if (!first) {
        throw new Error("expected payload to be forwarded");
      }
      assert.equal(first.playbackStatus, "paused");
      assert.equal(first.progress, 50);
    });

    it("drops malformed media payloads instead of trusting the event type", async () => {
      const { fire } = captureListen();
      const received: MediaSessionChangedPayload[] = [];
      await onMediaSessionChanged((status) => received.push(status));

      fire({
        available: true,
        playbackStatus: "playing",
        progress: 140,
        code: "available",
        checkedAt: 1_780_743_600_000,
      });
      fire({
        available: true,
        playbackStatus: "playing",
        progress: 10,
        code: "not-a-code",
        checkedAt: 1_780_743_600_000,
      });

      assert.equal(received.length, 0);
    });

    it("returns the unlisten function for cleanup", async () => {
      const { unlisten } = captureListen();

      const unlistenFn = await onMediaSessionChanged(() => {});

      assert.equal(typeof unlistenFn, "function");
      unlistenFn();
      assert.equal(unlisten.mock.calls.length, 1);
    });

    it("propagates rejection when Tauri listen fails", async () => {
      listenMock.mockRejectedValue(new Error("not in tauri environment"));

      let rejected = false;
      try {
        await onMediaSessionChanged(() => {});
      } catch {
        rejected = true;
      }
      assert.equal(rejected, true);
    });
  });

  describe("parseMediaSessionChangedPayload", () => {
    it("accepts native no-timeline facts and keeps optional timeline fields absent", () => {
      const result = parseMediaSessionChangedPayload({
        available: true,
        playbackStatus: "playing",
        progress: 0,
        code: "no-timeline",
        checkedAt: 1_780_743_600_000,
      });

      assert.equal(result?.code, "no-timeline");
      assert.equal(result?.positionMs, undefined);
      assert.equal(result?.durationMs, undefined);
    });

    it("rejects malformed transport support and contradictory unsupported sessions", () => {
      const wire = {
        available: true,
        playbackStatus: "playing",
        progress: 20,
        code: "available",
        checkedAt: 1,
      };
      for (const invalid of [
        { ...wire, controllable: "false" },
        { ...wire, code: "unsupported" },
      ]) {
        assert.equal(parseMediaSessionChangedPayload(invalid), undefined);
      }
    });

    it("rejects negative timeline values and implausibly future timestamps", () => {
      assert.equal(
        parseMediaSessionChangedPayload({
          available: true,
          playbackStatus: "paused",
          progress: 20,
          positionMs: -1,
          code: "available",
          checkedAt: 1,
        }),
        undefined,
      );
      assert.equal(
        parseMediaSessionChangedPayload({
          available: true,
          playbackStatus: "paused",
          progress: 20,
          code: "available",
          checkedAt: Date.now() + 2 * 24 * 60 * 60 * 1_000,
        }),
        undefined,
      );
    });
  });

  // ── onNotificationsChanged (sister listener, same contract) ──

  describe("onNotificationsChanged", () => {
    it("returns a Promise<UnlistenFn>", async () => {
      const { unlisten } = captureListen();
      const unlistenFn = await onNotificationsChanged(() => {});
      assert.equal(unlistenFn, unlisten);
    });

    it("subscribes to the notifications event name", async () => {
      captureListen();
      await onNotificationsChanged(() => {});
      assert.equal(listenMock.mock.calls[0]?.[0], NOTIFICATIONS_CHANGED_EVENT);
    });

    it("forwards the summary payload to the handler", async () => {
      const { fire } = captureListen();
      const received: NotificationSummary[] = [];
      await onNotificationsChanged((summary) => received.push(summary));

      const payload: NotificationSummary = {
        focusAssistActive: true,
        checkedAt: 1_780_743_600_000,
      };
      fire(payload);

      assert.equal(received.length, 1);
      assert.deepEqual(received[0], payload);
    });

    it("returns the unlisten function for cleanup", async () => {
      const { unlisten } = captureListen();
      const unlistenFn = await onNotificationsChanged(() => {});
      assert.equal(typeof unlistenFn, "function");
      unlistenFn();
      assert.equal(unlisten.mock.calls.length, 1);
    });
  });

  // ── onDownloadChanged (sister listener, same contract) ────────

  describe("onDownloadChanged", () => {
    it("returns a Promise<UnlistenFn>", async () => {
      const { unlisten } = captureListen();
      const unlistenFn = await onDownloadChanged(() => {});
      assert.equal(unlistenFn, unlisten);
    });

    it("subscribes to the download-changed event name", async () => {
      captureListen();
      await onDownloadChanged(() => {});
      assert.equal(listenMock.mock.calls[0]?.[0], DOWNLOAD_CHANGED_EVENT);
    });

    it("forwards a downloading payload to the handler", async () => {
      const { fire } = captureListen();
      const received: DownloadChangedPayload[] = [];
      await onDownloadChanged((status) => received.push(status));

      const payload: DownloadChangedPayload = {
        status: "active",
        activeDownloads: 2,
        progress: 33,
        progressAccuracy: "exact",
        controllable: false,
        code: "available",
        checkedAt: 1_780_743_600_000,
      };
      fire(payload);

      assert.equal(received.length, 1);
      assert.deepEqual(received[0], payload);
    });

    it("forwards a completed payload without mutating it", async () => {
      const { fire } = captureListen();
      const received: DownloadChangedPayload[] = [];
      await onDownloadChanged((status) => received.push(status));

      fire({
        status: "completed",
        activeDownloads: 0,
        progressAccuracy: "none",
        controllable: false,
        code: "available",
        checkedAt: 12345,
      });

      const first = received[0];
      if (!first) {
        throw new Error("expected payload to be forwarded");
      }
      assert.equal(first.status, "completed");
      assert.equal(first.progress, undefined);
      assert.equal(first.checkedAt, 12345);
    });

    it("ignores malformed native event payloads", async () => {
      const { fire } = captureListen();
      const received: DownloadChangedPayload[] = [];
      await onDownloadChanged((status) => received.push(status));

      fire({
        status: "active",
        activeDownloads: 1,
        progressAccuracy: "not-real",
        controllable: false,
        code: "available",
        checkedAt: 12345,
      });

      assert.equal(received.length, 0);
    });

    it("returns the unlisten function for cleanup", async () => {
      const { unlisten } = captureListen();
      const unlistenFn = await onDownloadChanged(() => {});
      assert.equal(typeof unlistenFn, "function");
      unlistenFn();
      assert.equal(unlisten.mock.calls.length, 1);
    });

    it("propagates rejection when Tauri listen fails", async () => {
      listenMock.mockRejectedValue(new Error("not in tauri environment"));

      let rejected = false;
      try {
        await onDownloadChanged(() => {});
      } catch {
        rejected = true;
      }
      assert.equal(rejected, true);
    });
  });

  // ── parseDownloadChangedPayload ───────────────────────────────

  describe("parseDownloadChangedPayload", () => {
    it("maps a well-formed downloading payload", () => {
      const result = parseDownloadChangedPayload({
        status: "active",
        activeDownloads: 1,
        progress: 42,
        progressAccuracy: "exact",
        controllable: false,
        code: "available",
        checkedAt: 1_780_743_600_000,
      });
      assert.deepEqual(result, {
        status: "active",
        activeDownloads: 1,
        progress: 42,
        progressAccuracy: "exact",
        controllable: false,
        code: "available",
        checkedAt: 1_780_743_600_000,
      });
    });

    it("maps a completed payload", () => {
      const result = parseDownloadChangedPayload({
        status: "completed",
        activeDownloads: 0,
        progressAccuracy: "none",
        controllable: false,
        code: "available",
        checkedAt: 1,
      });
      assert.equal(result?.status, "completed");
      assert.equal(result?.progress, undefined);
    });

    it("maps an ended observation without inventing a successful completion", () => {
      const result = parseDownloadChangedPayload({
        status: "ended_unknown",
        activeDownloads: 0,
        progressAccuracy: "none",
        controllable: false,
        code: "available",
        checkedAt: 1,
      });

      assert.equal(result?.status, "ended_unknown");
      assert.equal(result?.progress, undefined);
      assert.equal(result?.controllable, false);
    });

    it("rejects out-of-range progress instead of inventing a percentage", () => {
      const tooHigh = parseDownloadChangedPayload({
        status: "active",
        activeDownloads: 1,
        progress: 250,
        progressAccuracy: "exact",
        controllable: false,
        code: "available",
        checkedAt: 1,
      });
      assert.equal(tooHigh, undefined);

      const tooLow = parseDownloadChangedPayload({
        status: "active",
        activeDownloads: 1,
        progress: -10,
        progressAccuracy: "exact",
        controllable: false,
        code: "available",
        checkedAt: 1,
      });
      assert.equal(tooLow, undefined);
    });

    it("returns undefined for a primitive payload", () => {
      assert.equal(parseDownloadChangedPayload("nope"), undefined);
    });

    it("returns undefined for a null payload", () => {
      assert.equal(parseDownloadChangedPayload(null), undefined);
    });

    it("returns undefined when a required field is missing", () => {
      const result = parseDownloadChangedPayload({
        status: "active",
        activeDownloads: 1,
        progress: 42,
        progressAccuracy: "exact",
        controllable: false,
        // code + checkedAt missing
      });
      assert.equal(result, undefined);
    });

    it("returns undefined for an invalid status", () => {
      const result = parseDownloadChangedPayload({
        status: "stalled",
        activeDownloads: 1,
        progress: 42,
        code: "available",
        checkedAt: 1,
      });
      assert.equal(result, undefined);
    });

    it("returns undefined when progress accuracy is missing or invalid", () => {
      const missingAccuracy = parseDownloadChangedPayload({
        status: "active",
        activeDownloads: 1,
        controllable: false,
        code: "available",
        checkedAt: 1,
      });
      const invalidAccuracy = parseDownloadChangedPayload({
        status: "active",
        activeDownloads: 1,
        progressAccuracy: "guess",
        controllable: false,
        code: "available",
        checkedAt: 1,
      });

      assert.equal(missingAccuracy, undefined);
      assert.equal(invalidAccuracy, undefined);
    });

    it("returns undefined when exact progress has no numeric value", () => {
      const result = parseDownloadChangedPayload({
        status: "active",
        activeDownloads: 1,
        progressAccuracy: "exact",
        controllable: false,
        code: "available",
        checkedAt: 1,
      });

      assert.equal(result, undefined);
    });

    it("rejects unbounded counts, negative timestamps, and inconsistent status facts", () => {
      const tooMany = parseDownloadChangedPayload({
        status: "active",
        activeDownloads: 1_001,
        progressAccuracy: "none",
        controllable: false,
        code: "available",
        checkedAt: 1,
      });
      const negativeTimestamp = parseDownloadChangedPayload({
        status: "active",
        activeDownloads: 1,
        progressAccuracy: "none",
        controllable: false,
        code: "available",
        checkedAt: -1,
      });
      const activeWithoutDownloads = parseDownloadChangedPayload({
        status: "active",
        activeDownloads: 0,
        progressAccuracy: "none",
        controllable: false,
        code: "available",
        checkedAt: 1,
      });
      const terminalWithDownloads = parseDownloadChangedPayload({
        status: "ended_unknown",
        activeDownloads: 1,
        progressAccuracy: "none",
        controllable: false,
        code: "available",
        checkedAt: 1,
      });
      const implausiblyFuture = parseDownloadChangedPayload({
        status: "active",
        activeDownloads: 1,
        progressAccuracy: "none",
        controllable: false,
        code: "available",
        checkedAt: Date.now() + 2 * 24 * 60 * 60 * 1_000,
      });

      assert.equal(tooMany, undefined);
      assert.equal(negativeTimestamp, undefined);
      assert.equal(activeWithoutDownloads, undefined);
      assert.equal(terminalWithDownloads, undefined);
      assert.equal(implausiblyFuture, undefined);
    });
  });

  // ── loadDownloadState (polling fetcher) ───────────────────────

  describe("loadDownloadState", () => {
    function makeInvoke(result: unknown, calls: string[]): TauriInvoke {
      return async (command) => {
        calls.push(command);
        return result;
      };
    }

    it("returns undefined when no Tauri invoke is available", async () => {
      const result = await loadDownloadState(undefined);
      assert.equal(result, undefined);
    });

    it("invokes get_download_state and maps a well-formed payload", async () => {
      const calls: string[] = [];
      const invoke = makeInvoke(
        {
          status: "active",
          activeDownloads: 1,
          progress: 42,
          progressAccuracy: "exact",
          controllable: false,
          code: "available",
          checkedAt: 1_780_743_600_000,
        },
        calls,
      );

      const result = await loadDownloadState(invoke);

      assert.deepEqual(calls, ["get_download_state"]);
      assert.deepEqual(result, {
        status: "active",
        activeDownloads: 1,
        progress: 42,
        progressAccuracy: "exact",
        controllable: false,
        code: "available",
        checkedAt: 1_780_743_600_000,
      });
    });

    it("returns undefined when the native boundary rejects", async () => {
      const invoke: TauriInvoke = async () => {
        throw new Error("download state failed");
      };
      const result = await loadDownloadState(invoke);
      assert.equal(result, undefined);
    });

    it("returns undefined when the payload is malformed", async () => {
      const invoke = makeInvoke({ status: "downloading" }, []);
      const result = await loadDownloadState(invoke);
      assert.equal(result, undefined);
    });
  });

  // ── getDownloadMonitorSupport ─────────────────────────────────

  describe("getDownloadMonitorSupport", () => {
    // `navigator.platform` is what the support helper reads, so each test sets
    // it explicitly. We redefine it per-test (configurable) and restore the
    // original descriptor in beforeEach to keep tests isolated.
    function setNavigatorPlatform(platform: string): void {
      Object.defineProperty(globalThis, "navigator", {
        value: { platform },
        configurable: true,
        writable: true,
      });
    }

    beforeEach(() => {
      const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
      if (original) {
        // Restore once at the start of each test; runs before the test body's
        // own redefinition so prior-test mutations never leak.
        Object.defineProperty(globalThis, "navigator", original);
      }
      delete (globalThis as Record<string, unknown>).__TAURI__;
    });

    function setTauriInvoke(): void {
      (globalThis as Record<string, unknown>).__TAURI__ = {
        core: { invoke: async () => undefined },
      };
    }

    it("returns unsupported when no Tauri invoke is available", () => {
      setNavigatorPlatform("Win32");
      assert.equal(getDownloadMonitorSupport(), "unsupported");
    });

    it("returns available on Windows in a Tauri runtime", () => {
      setTauriInvoke();
      setNavigatorPlatform("Win32");
      assert.equal(getDownloadMonitorSupport(), "available");
    });

    it("probes native Linux and macOS builds without assuming directory access", () => {
      setTauriInvoke();
      setNavigatorPlatform("Linux x86_64");
      assert.equal(getDownloadMonitorSupport(), "preflight");
      setNavigatorPlatform("MacIntel");
      assert.equal(getDownloadMonitorSupport(), "preflight");
      setNavigatorPlatform("iPhone");
      assert.equal(getDownloadMonitorSupport(), "unsupported");
    });

    it("returns unsupported when navigator is unavailable", () => {
      setTauriInvoke();
      Object.defineProperty(globalThis, "navigator", {
        value: undefined,
        configurable: true,
      });
      assert.equal(getDownloadMonitorSupport(), "unsupported");
    });
  });

  // ── getFocusAssistState (polling fetcher) ────────────────────

  describe("getFocusAssistState", () => {
    function makeInvoke(result: unknown, calls: string[]): TauriInvoke {
      return async (command) => {
        calls.push(command);
        return result;
      };
    }

    it("returns undefined when no Tauri invoke is available", async () => {
      const result = await getFocusAssistState(undefined);

      assert.equal(result, undefined);
    });

    it("invokes get_focus_assist_state and maps a well-formed payload", async () => {
      const calls: string[] = [];
      const invoke = makeInvoke(
        {
          active: true,
          profile: "priority-only",
          code: "available",
          controllable: true,
          checkedAt: 1_780_743_600_000,
        },
        calls,
      );

      const result = await getFocusAssistState(invoke);

      assert.deepEqual(calls, ["get_focus_assist_state"]);
      assert.deepEqual(result, {
        active: true,
        profile: "priority-only",
        code: "available",
        controllable: true,
        checkedAt: 1_780_743_600_000,
      });
    });

    it("rejects non-boolean active instead of treating it as inactive", async () => {
      const invoke = makeInvoke(
        { active: "yes", profile: "off", code: "available", controllable: true, checkedAt: 1 },
        [],
      );
      const result = await getFocusAssistState(invoke);

      assert.equal(result, undefined);
    });

    it("rejects a non-string profile instead of inventing an empty label", async () => {
      const invoke = makeInvoke(
        { active: true, profile: 42, code: "available", controllable: true, checkedAt: 1 },
        [],
      );
      const result = await getFocusAssistState(invoke);

      assert.equal(result, undefined);
    });

    it("rejects a payload that omits capability facts", async () => {
      const invoke = makeInvoke({ active: false, profile: "off", checkedAt: 1 }, []);
      const result = await getFocusAssistState(invoke);

      assert.equal(result, undefined);
    });

    it("rejects an unknown observation code", async () => {
      const invoke = makeInvoke(
        { active: false, profile: "off", code: "unknown", controllable: false, checkedAt: 1 },
        [],
      );
      const result = await getFocusAssistState(invoke);

      assert.equal(result, undefined);
    });

    it("rejects an active observation that is not available", async () => {
      const invoke = makeInvoke(
        {
          active: true,
          profile: "off",
          code: "permission-denied",
          controllable: false,
          checkedAt: 1,
        },
        [],
      );
      const result = await getFocusAssistState(invoke);

      assert.equal(result, undefined);
    });

    it("rejects a non-number checkedAt", async () => {
      const invoke = makeInvoke(
        { active: false, profile: "off", code: "available", controllable: true, checkedAt: "soon" },
        [],
      );
      const result = await getFocusAssistState(invoke);

      assert.equal(result, undefined);
    });

    it("returns undefined for a primitive payload", async () => {
      const invoke = makeInvoke(true, []);
      const result = await getFocusAssistState(invoke);

      assert.equal(result, undefined);
    });

    it("returns undefined for a null payload", async () => {
      const invoke = makeInvoke(null, []);
      const result = await getFocusAssistState(invoke);

      assert.equal(result, undefined);
    });

    it("returns undefined when the native boundary rejects", async () => {
      const invoke: TauriInvoke = async () => {
        throw new Error("focus assist unavailable");
      };
      const result = await getFocusAssistState(invoke);

      assert.equal(result, undefined);
    });
  });

  // ── getNotificationSummary (polling fetcher) ────────────────

  describe("getFocusAssistMonitorSupport", () => {
    beforeEach(() => {
      delete (globalThis as Record<string, unknown>).__TAURI__;
    });

    afterEach(() => {
      vi.unstubAllGlobals();
      delete (globalThis as Record<string, unknown>).__TAURI__;
    });

    it("returns unsupported outside the Tauri runtime", () => {
      vi.stubGlobal("navigator", { platform: "Win32" });

      assert.equal(getFocusAssistMonitorSupport(), "unsupported");
    });

    it.each(["Win32", "Linux", "MacIntel"])("awaits native focus facts on %s", (platform) => {
      vi.stubGlobal("navigator", { platform });
      vi.stubGlobal("__TAURI__", { core: { invoke: async () => undefined } });
      assert.equal(getFocusAssistMonitorSupport(), "preflight");
    });
  });

  describe("getNotificationSummary", () => {
    function makeInvoke(result: unknown, calls: string[]): TauriInvoke {
      return async (command) => {
        calls.push(command);
        return result;
      };
    }

    it("returns undefined when no Tauri invoke is available", async () => {
      const result = await getNotificationSummary(undefined);

      assert.equal(result, undefined);
    });

    it("invokes get_notification_summary and maps a well-formed payload", async () => {
      const calls: string[] = [];
      const invoke = makeInvoke({ focusAssistActive: true, checkedAt: 1_780_743_600_000 }, calls);

      const result = await getNotificationSummary(invoke);

      assert.deepEqual(calls, ["get_notification_summary"]);
      assert.deepEqual(result, {
        focusAssistActive: true,
        checkedAt: 1_780_743_600_000,
      });
    });

    it("normalizes a non-boolean focusAssistActive to false", async () => {
      const invoke = makeInvoke({ focusAssistActive: 1, checkedAt: 1 }, []);
      const result = await getNotificationSummary(invoke);

      assert.equal(result?.focusAssistActive, false);
    });

    it("stamps checkedAt with the current time when the payload omits it", async () => {
      const before = Date.now();
      const invoke = makeInvoke({ focusAssistActive: false }, []);
      const result = await getNotificationSummary(invoke);
      const after = Date.now();

      assert.ok(result?.checkedAt >= before && result.checkedAt <= after);
    });

    it("stamps checkedAt when the payload carries a non-number value", async () => {
      const invoke = makeInvoke({ focusAssistActive: false, checkedAt: null }, []);
      const result = await getNotificationSummary(invoke);

      assert.ok(typeof result?.checkedAt === "number");
    });

    it("returns undefined for a primitive payload", async () => {
      const invoke = makeInvoke("nope", []);
      const result = await getNotificationSummary(invoke);

      assert.equal(result, undefined);
    });

    it("returns undefined when the native boundary rejects", async () => {
      const invoke: TauriInvoke = async () => {
        throw new Error("notification summary failed");
      };
      const result = await getNotificationSummary(invoke);

      assert.equal(result, undefined);
    });
  });
});
