import * as events from "@tauri-apps/api/event";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, expect, it, vi } from "vitest";

import * as runtime from "@/runtime/tauri/tauriRuntime";

import { DesktopPage } from "./DesktopPage";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

afterEach(() => vi.restoreAllMocks());

function nativeSettings(initiallyOpen = false) {
  let visible = initiallyOpen;
  const listeners = new Map<string, Set<(event: events.Event<unknown>) => void>>();
  const listen = vi.mocked(events.listen).mockImplementation(async (name, callback) => {
    const handlers = listeners.get(name) ?? new Set();
    listeners.set(name, handlers);
    handlers.add(callback);
    return () => handlers.delete(callback);
  });
  const emit = (name: string, payload: unknown) => {
    listeners.get(name)?.forEach((fn) => fn({ event: name, id: 1, payload }));
  };
  const invoke = vi.fn(async (command: string) => {
    if (command === "is_status_center_settings_open") return visible;
    if (command === "close_status_center_settings") {
      visible = false;
      emit("status-center://settings-closed", null);
    }
    return undefined;
  });
  vi.spyOn(runtime, "getTauriInvoke").mockReturnValue(invoke as runtime.TauriInvoke);
  return { emit, invoke, listen, listeners };
}

it.each(["tray", "menu"])(
  "opens from the %s event, selects a card, then restores the bar",
  async (source) => {
    const native = nativeSettings();
    const page = render(
      <StrictMode>
        <DesktopPage />
      </StrictMode>,
    );
    await act(async () => {});
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(native.listeners.get("status-center://open-settings")?.size).toBe(1);
    act(() => native.emit("status-center://open-settings", { source: "unknown" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    act(() => native.emit("status-center://open-settings", { source }));
    const dialog = screen.getByRole("dialog");
    // The full-row language hit target must stay inside its positioned row.
    const english = within(dialog).getByRole("button", { name: "English" });
    expect(english.closest(".win11-setting-row")).toHaveClass("is-last");
    expect(within(dialog).getByRole("button", { name: /close/i })).toHaveFocus();
    const media = within(dialog).getByRole("button", { name: "Media" });
    fireEvent.click(media);
    expect(media).toHaveAttribute("aria-pressed", "true");
    expect(media).toHaveClass("win11-template-card", "is-active");
    expect(
      within(page.container.querySelector(".product-status-center")!).getByText("Media"),
    ).toBeInTheDocument();
    await act(async () => {
      if (source === "tray") fireEvent.keyDown(document, { key: "Escape" });
      else fireEvent.click(within(dialog).getByRole("button", { name: /close/i }));
    });
    expect(native.invoke).toHaveBeenCalledWith("close_status_center_settings");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    page.unmount();
    expect(native.listeners.get("status-center://open-settings")?.size).toBe(0);
  },
);

it("keeps a newer tray event when the initial visibility read completes late", async () => {
  const native = nativeSettings();
  let finish!: (visible: boolean) => void;
  const pending = new Promise<boolean>((resolve) => {
    finish = resolve;
  });
  native.invoke.mockImplementation(async (command) =>
    command === "is_status_center_settings_open" ? pending : undefined,
  );
  const page = render(<DesktopPage />);
  await act(async () => {});
  expect(native.invoke).toHaveBeenCalledWith("is_status_center_settings_open");
  act(() => native.emit("status-center://open-settings", { source: "tray" }));
  await act(async () => finish(false));
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  page.unmount();
});

it("hydrates a native settings request made before React registered the listener", async () => {
  nativeSettings(true);
  const page = render(<DesktopPage />);
  expect(await screen.findByRole("dialog")).toBeInTheDocument();
  page.unmount();
});

it.each([false, true])(
  "announces a failed login change and clears it after a retry (initially %s)",
  async (initiallyEnabled) => {
    const native = nativeSettings(true);
    let denyWrite = true;
    native.invoke.mockImplementation(async (command) => {
      if (command === "is_status_center_settings_open") return true;
      if (command === "get_autostart_enabled") return initiallyEnabled;
      if (command === "set_autostart_enabled" && denyWrite)
        throw new Error("private registration path");
      return undefined;
    });
    render(<DesktopPage />);
    const dialog = await screen.findByRole("dialog");
    const toggle = within(dialog).getByRole("switch", { name: "Start at login" });
    expect(toggle).toHaveAttribute("aria-checked", String(initiallyEnabled));
    await act(async () => fireEvent.click(toggle));
    const feedback = within(dialog).getByText("Couldn’t change Start at login. Try again.");
    expect(feedback).toHaveAttribute("role", "status");
    expect(toggle).toHaveAttribute("aria-checked", String(initiallyEnabled));
    expect(dialog).not.toHaveTextContent("private registration path");
    denyWrite = false;
    await act(async () => fireEvent.click(toggle));
    expect(toggle).toHaveAttribute("aria-checked", String(!initiallyEnabled));
    expect(feedback).toBeEmptyDOMElement();
  },
);
