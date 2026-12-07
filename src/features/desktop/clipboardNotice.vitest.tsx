import { act, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import i18n from "@/i18n";
import { CLIPBOARD_CHANGED_EVENT } from "@/runtime/system/systemMonitorRuntime";

import { DesktopPage } from "./DesktopPage";

const { listeners } = vi.hoisted(() => ({
  listeners: new Map<string, (event: { payload: unknown }) => void>(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string, handler: (event: { payload: unknown }) => void) => {
    listeners.set(name, handler);
    return () => listeners.delete(name);
  },
}));

afterEach(() => {
  listeners.clear();
  vi.useRealTimers();
});

it("refreshes the visible copy notice for five seconds after each new copy", async () => {
  vi.useFakeTimers();
  const { container, unmount } = render(<DesktopPage />);
  const copy = () => {
    const deliver = listeners.get(CLIPBOARD_CHANGED_EVENT);
    expect(deliver).toBeDefined();
    deliver?.({
      payload: { copiedAt: Date.now(), text: "https://private.example", sourceApp: "PrivateApp" },
    });
  };
  expect(screen.queryByText("Copied")).not.toBeInTheDocument();
  await act(async () => copy());
  expect(screen.getByText("Copied")).toBeInTheDocument();
  expect(container.textContent).not.toMatch(/private\.example|PrivateApp/);
  expect(screen.queryByRole("button", { name: /open in browser/i })).not.toBeInTheDocument();

  await act(async () => vi.advanceTimersByTimeAsync(4_000));
  await act(async () => copy());
  await act(async () => vi.advanceTimersByTimeAsync(4_999));
  expect(screen.getByText("Copied")).toBeInTheDocument();
  await act(async () => vi.advanceTimersByTimeAsync(1));
  expect(screen.queryByText("Copied")).not.toBeInTheDocument();
  expect(container.querySelector(".product-status-icon-resident")).toBeInTheDocument();

  unmount();
  expect(listeners.has(CLIPBOARD_CHANGED_EVENT)).toBe(false);
});

it("translates a visible notice without another copy or a new five-second deadline", async () => {
  vi.useFakeTimers();
  const previousLanguage = i18n.language;
  await i18n.changeLanguage("en");
  const page = render(<DesktopPage />);
  try {
    await act(async () => {
      listeners.get(CLIPBOARD_CHANGED_EVENT)?.({ payload: { copiedAt: Date.now() } });
    });
    expect(screen.getByText("Copied")).toBeInTheDocument();
    await act(async () => vi.advanceTimersByTimeAsync(3_000));
    await act(async () => {
      await i18n.changeLanguage("zh-CN");
    });
    expect(screen.getByText("已复制")).toBeInTheDocument();
    expect(screen.queryByText("Copied")).not.toBeInTheDocument();
    await act(async () => vi.advanceTimersByTimeAsync(2_000));
    expect(screen.queryByText("已复制")).not.toBeInTheDocument();
    expect(page.container.querySelector(".product-status-icon-resident")).toBeInTheDocument();
  } finally {
    page.unmount();
    await i18n.changeLanguage(previousLanguage);
  }
});
