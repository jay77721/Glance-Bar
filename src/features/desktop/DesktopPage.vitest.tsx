import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import i18n from "@/i18n";
import * as monitor from "@/runtime/system/systemMonitorRuntime";
import * as tauri from "@/runtime/tauri/tauriRuntime";

import * as settings from "./hooks/useSettingsUI";
import { DesktopPage } from "./DesktopPage";

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("displays observed downloads and returns to the resident card after an unconfirmed end", async () => {
  vi.useFakeTimers();
  vi.spyOn(monitor, "getDownloadMonitorSupport").mockReturnValue("available");
  vi.spyOn(monitor, "loadDownloadState").mockResolvedValue(undefined);
  const subscription = vi.spyOn(monitor, "onDownloadChanged").mockResolvedValue(() => {});
  const { container, unmount } = render(<DesktopPage />);
  const publish = (wirePayload: unknown) => {
    const payload = monitor.parseDownloadChangedPayload(wirePayload);
    if (payload) subscription.mock.calls[0]![0](payload);
  };
  const observation = {
    activeDownloads: 2,
    progress: null,
    progressAccuracy: "none",
    controllable: false,
    code: "available",
    checkedAt: Date.now(),
  } as const;

  await act(async () => publish({ ...observation, status: "active" }));
  expect(screen.getByText("2 downloads")).toBeInTheDocument();
  expect(screen.getByRole("progressbar")).not.toHaveAttribute("aria-valuenow");
  expect(screen.queryByRole("button", { name: /pause|resume|cancel/i })).not.toBeInTheDocument();

  act(() => publish({ ...observation, activeDownloads: 0, status: "ended_unknown" }));
  expect(screen.getByText("Outcome could not be confirmed")).toBeInTheDocument();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(7_999);
  });
  expect(screen.getByText("Download ended")).toBeInTheDocument();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });
  expect(screen.queryByText("Download ended")).not.toBeInTheDocument();
  expect(container.querySelector(".product-status-icon-resident")).toBeInTheDocument();
  unmount();
});

it("renders a live native download in the selected language without a new observation", async () => {
  vi.spyOn(monitor, "getDownloadMonitorSupport").mockReturnValue("available");
  vi.spyOn(monitor, "loadDownloadState").mockResolvedValue(undefined);
  const subscription = vi.spyOn(monitor, "onDownloadChanged").mockResolvedValue(() => {});
  const page = render(<DesktopPage />);
  const publish = (status: monitor.DownloadChangedPayload["status"], activeDownloads: number) => {
    const payload = monitor.parseDownloadChangedPayload({
      status,
      activeDownloads,
      checkedAt: Date.now(),
      code: status === "error" ? "permission-denied" : "available",
      progressAccuracy: "none",
      controllable: false,
    });
    expect(payload).toBeDefined();
    act(() => subscription.mock.calls[0]![0](payload!));
  };
  try {
    await act(async () => {
      await i18n.changeLanguage("en");
    });
    publish("active", 1);
    expect(screen.getByText("Downloading")).toBeInTheDocument();
    publish("active", 2);
    expect(screen.getByText("2 downloads")).toBeInTheDocument();
    await act(async () => {
      await i18n.changeLanguage("zh-CN");
    });
    expect(screen.getByText("正在下载 2 项")).toBeInTheDocument();
    expect(screen.getByText("下载任务")).toBeInTheDocument();
    expect(screen.getByText("进行中")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "下载进度不可用" })).not.toHaveAttribute(
      "aria-valuenow",
    );
    publish("ended_unknown", 0);
    expect(screen.getByText("下载已结束")).toBeInTheDocument();
    expect(screen.getByText("无法确认下载结果")).toBeInTheDocument();
    publish("error", 0);
    expect(screen.getByText("下载状态不可用")).toBeInTheDocument();
    expect(screen.getByText("无法读取下载活动")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  } finally {
    page.unmount();
    await act(async () => {
      await i18n.changeLanguage("en");
    });
  }
});

it("shows the selected card immediately, renews its deadline and resumes automatic priority", async () => {
  vi.useFakeTimers();
  vi.spyOn(settings, "useSettingsUI").mockReturnValue({
    settingsOpen: true,
    openSettings: vi.fn(),
    closeSettings: vi.fn(),
    showNativeContextMenu: vi.fn(),
    handleOpenSettingsClick: vi.fn(),
  });
  vi.spyOn(monitor, "getDownloadMonitorSupport").mockReturnValue("available");
  vi.spyOn(monitor, "loadDownloadState").mockResolvedValue(undefined);
  const downloads = vi.spyOn(monitor, "onDownloadChanged").mockResolvedValue(() => {});
  const media = vi.spyOn(monitor, "onMediaSessionChanged").mockResolvedValue(() => {});
  const { container, unmount } = render(<DesktopPage />);
  const card = within(container.querySelector(".product-status-center")!);
  const chooseMedia = () => fireEvent.click(screen.getByRole("button", { name: "Media" }));
  await act(async () => {
    media.mock.calls[0]![0]({
      available: true,
      playbackStatus: "playing",
      title: "My track",
      artist: "Player",
      progress: 50,
      code: "available",
      checkedAt: Date.now(),
    });
    downloads.mock.calls[0]![0]({
      status: "active",
      activeDownloads: 1,
      progressAccuracy: "none",
      controllable: false,
      code: "available",
      checkedAt: Date.now(),
    });
  });
  expect(card.getByText("Downloading")).toBeInTheDocument();
  chooseMedia();
  expect(card.getByText("My track")).toBeInTheDocument();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5_000);
  });
  chooseMedia();
  act(() => {
    const ended = monitor.parseMediaSessionChangedPayload({
      available: false,
      positionMs: null,
      durationMs: null,
      playbackStatus: "unavailable",
      title: "",
      artist: "",
      progress: 0,
      code: "no-session",
      checkedAt: Date.now(),
    });
    expect(ended).toBeDefined();
    media.mock.calls[0]![0](ended!);
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(19_999);
  });
  expect(card.getByText("Media")).toBeInTheDocument();
  expect(card.getByText("No current activity")).toBeInTheDocument();
  expect(card.queryByRole("button")).not.toBeInTheDocument();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });
  expect(card.getByText("Downloading")).toBeInTheDocument();
  chooseMedia();
  unmount();
  const next = render(<DesktopPage />);
  expect(next.container.querySelector(".product-status-icon-resident")).toBeInTheDocument();
  next.unmount();
});

it("keeps read-only media visible without transport buttons on the initial read and later events", async () => {
  vi.useFakeTimers();
  const wire = {
    available: true,
    controllable: false,
    playbackStatus: "playing",
    progress: 20,
    positionMs: 1_000,
    durationMs: 5_000,
    title: "First track",
    artist: "First artist",
    code: "available",
    checkedAt: Date.now(),
  };
  const loadStatus = tauri.loadTauriMediaSessionStatus;
  vi.spyOn(tauri, "loadTauriMediaSessionStatus").mockImplementation(() =>
    loadStatus({ invoke: async () => wire }),
  );
  const subscription = vi.spyOn(monitor, "onMediaSessionChanged").mockResolvedValue(() => {});
  const { container, unmount } = render(<DesktopPage />);
  const card = within(container.querySelector(".product-status-center")!);
  await act(async () => {});
  expect(card.getByText("First track")).toBeInTheDocument();
  expect(card.getByRole("paragraph")).toHaveTextContent("First artist");
  expect(card.getByText("0:01 / 0:05")).toBeInTheDocument();
  expect(card.queryByRole("button")).not.toBeInTheDocument();

  const publish = (raw: unknown) => {
    const observed = monitor.parseMediaSessionChangedPayload(raw);
    if (observed) subscription.mock.calls[0]![0](observed);
  };
  act(() => publish({ ...wire, title: "Second track", artist: "Second artist" }));
  expect(card.getByText("Second track")).toBeInTheDocument();
  expect(card.getByRole("paragraph")).toHaveTextContent("Second artist");
  expect(card.queryByRole("button")).not.toBeInTheDocument();

  await act(async () => {
    await i18n.changeLanguage("zh-CN");
  });
  try {
    act(() =>
      publish({
        ...wire,
        playbackStatus: "paused",
        title: "Second track",
        artist: "Second artist",
      }),
    );
    expect(card.getByText("Second track")).toBeInTheDocument();
    expect(card.getByText("已暂停")).toBeInTheDocument();
    expect(card.getByRole("paragraph")).toHaveTextContent("Second artist");
    expect(card.queryByRole("button")).not.toBeInTheDocument();
    act(() => publish({ ...wire, playbackStatus: "paused", title: "", artist: "" }));
    expect(container.querySelector(".product-status-state-copy strong")).toHaveTextContent("媒体");
  } finally {
    await act(async () => {
      await i18n.changeLanguage("en");
    });
  }

  // Windows builds predating the transport fact already supported all three actions.
  act(() => publish({ ...wire, title: "Legacy session", controllable: undefined }));
  expect(card.getByRole("button", { name: "Pause" })).toBeEnabled();
  expect(card.getByRole("button", { name: "Previous" })).toBeEnabled();
  expect(card.getByRole("button", { name: "Next" })).toBeEnabled();

  act(() =>
    publish({ ...wire, available: false, playbackStatus: "unsupported", code: "unsupported" }),
  );
  expect(container.querySelector(".product-status-icon-resident")).toBeInTheDocument();
  unmount();
});

it("updates individual native media controls on the initial observation and player changes", async () => {
  vi.useFakeTimers();
  const wire = {
    available: true,
    controllable: true,
    playbackStatus: "playing",
    progress: 50,
    code: "available",
    title: "Browser track",
    artist: "Browser artist",
    checkedAt: Date.now(),
    supportedActions: { play: false, pause: true, previous: false, next: false },
  };
  const load = tauri.loadTauriMediaSessionStatus;
  vi.spyOn(tauri, "loadTauriMediaSessionStatus").mockImplementation(() =>
    load({ invoke: async () => wire }),
  );
  const subscription = vi.spyOn(monitor, "onMediaSessionChanged").mockResolvedValue(() => {});
  const { container, unmount } = render(<DesktopPage />);
  const card = within(container.querySelector(".product-status-center")!);
  await act(async () => {});
  expect(card.getByText("Browser track")).toBeInTheDocument();
  expect(card.getByRole("button", { name: "Pause" })).toBeEnabled();
  expect(card.queryByRole("button", { name: /previous|next|play/i })).not.toBeInTheDocument();

  const caps = { play: true, pause: false, previous: false, next: true };
  const paused = monitor.parseMediaSessionChangedPayload({
    ...wire,
    playbackStatus: "paused",
    supportedActions: caps,
  });
  expect(paused).toBeDefined();
  act(() => subscription.mock.calls[0]![0](paused!));
  expect(card.getByRole("button", { name: "Play" })).toBeEnabled();
  expect(card.getByRole("button", { name: "Next" })).toBeEnabled();
  expect(card.queryByRole("button", { name: /pause|previous/i })).not.toBeInTheDocument();

  for (const incorrect of [null, { ...caps, previous: "true" }, { play: true }]) {
    const bad = { ...wire, supportedActions: incorrect };
    expect(monitor.parseMediaSessionChangedPayload(bad)).toBeUndefined();
    expect((await load({ invoke: async () => bad })).ok).toBe(false);
  }
  unmount();
});

it("displays native read-only focus, observed completion, and withdrawal without timer or actions", async () => {
  vi.useFakeTimers();
  vi.spyOn(monitor, "getFocusAssistMonitorSupport").mockReturnValue("preflight");
  const active = {
    active: true,
    profile: "",
    code: "available",
    controllable: false,
    checkedAt: Date.now(),
  } as const;
  vi.spyOn(monitor, "getFocusAssistState").mockResolvedValue(active);
  const subscription = vi.spyOn(monitor, "onFocusAssistChanged").mockResolvedValue(() => {});
  const { container, unmount } = render(<DesktopPage />);
  const card = within(container.querySelector(".product-status-center")!);
  await act(async () => {});
  expect(card.getByText("Focus Mode")).toBeVisible();
  expect(card.getByText("Focus mode enabled")).toBeVisible();
  expect(card.queryByRole("button")).not.toBeInTheDocument();
  expect(card.queryByRole("progressbar")).not.toBeInTheDocument();

  const publish = (raw: unknown) => {
    const state = monitor.parseFocusAssistState(raw);
    if (state) subscription.mock.calls[0]![0](state);
  };
  act(() => publish({ ...active, active: false }));
  expect(card.getAllByText("Focus session ended")[0]).toBeVisible();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(8_001);
  });
  expect(container.querySelector(".product-status-icon-resident")).toBeInTheDocument();

  act(() => publish({ ...active, checkedAt: Date.now() }));
  expect(card.getByText("Focus Mode")).toBeVisible();
  act(() => publish({ ...active, active: false, code: "unsupported", checkedAt: Date.now() }));
  expect(container.querySelector(".product-status-icon-resident")).toBeInTheDocument();
  unmount();
});
