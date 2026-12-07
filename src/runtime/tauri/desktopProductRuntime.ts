import { listen, type Event, type UnlistenFn } from "@tauri-apps/api/event";

import type {
  DesktopStatusLanguage,
  DesktopStatusMenuActionId,
  DesktopStatusPreferencesPayload,
  DesktopStatusWindowPosition,
} from "@/entities";

import { isRecord } from "../../shared/lib/runtimeGuards";

export const STATUS_CENTER_SETTINGS_EVENT = "status-center://settings";

export type StatusCenterMenuAction =
  | "refresh-data"
  | "toggle-always-float"
  | "toggle-avoid-fullscreen"
  | "toggle-lock-position"
  | "reset-position"
  | "open-settings"
  | "quit";

export type StatusCenterMenuActionPayload = {
  action: StatusCenterMenuAction;
  checked?: boolean;
};

export type WindowPolicySupport = { alwaysFloat: boolean; avoidFullscreen: boolean };

export type StatusCenterSettingsPayload = DesktopStatusPreferencesPayload & {
  windowPolicy?: WindowPolicySupport;
};

export function parseStatusCenterMenuActionPayload(
  value: unknown,
): StatusCenterMenuActionPayload | undefined {
  if (!isRecord(value)) {
    return undefined;
  }

  const action = normalizeStatusCenterMenuAction(value.action);
  if (!action) {
    return undefined;
  }

  return {
    action,
    checked: typeof value.checked === "boolean" ? value.checked : undefined,
  };
}

export function parseStatusCenterSettingsPayload(
  value: unknown,
): StatusCenterSettingsPayload | undefined {
  if (!isRecord(value) || !isDesktopStatusPreferences(value.preferences)) {
    return undefined;
  }

  const preferences = value.preferences;
  const policy = value.windowPolicy;
  return {
    ...(isRecord(policy) &&
    typeof policy.alwaysFloat === "boolean" &&
    typeof policy.avoidFullscreen === "boolean"
      ? {
          windowPolicy: {
            alwaysFloat: policy.alwaysFloat,
            avoidFullscreen: policy.avoidFullscreen,
          },
        }
      : {}),
    preferences: {
      alwaysFloat: preferences.alwaysFloat,
      avoidFullscreen: preferences.avoidFullscreen,
      lockPosition: preferences.lockPosition,
      ...(isDesktopStatusWindowPosition(preferences.windowPosition)
        ? { windowPosition: { ...preferences.windowPosition } }
        : {}),
      ...(isDesktopStatusLanguage(preferences.language) ? { language: preferences.language } : {}),
    },
  };
}

export async function listenStatusCenterSettings(
  handler: (payload: StatusCenterSettingsPayload, event: Event<unknown>) => void | Promise<void>,
): Promise<UnlistenFn> {
  return listen(STATUS_CENTER_SETTINGS_EVENT, async (event) => {
    const payload = parseStatusCenterSettingsPayload(event.payload);
    if (!payload) {
      return;
    }

    await handler(payload, event);
  });
}

/** Listen on the same main webview label used by Rust's emit_to. */
export async function listenStatusCenterSettingsVisibility(
  handler: (open: boolean) => void,
): Promise<UnlistenFn> {
  const target = { target: "main" };
  const offOpen = await listen(
    "status-center://open-settings",
    ({ payload }) => {
      if (
        isRecord(payload) &&
        (payload.source === "tray" || payload.source === "menu" || payload.source === "invoke")
      ) {
        handler(true);
      }
    },
    target,
  );
  try {
    const offClose = await listen("status-center://settings-closed", () => handler(false), target);
    return () => {
      offOpen();
      offClose();
    };
  } catch (error) {
    offOpen();
    throw error;
  }
}

function isStatusCenterMenuAction(value: unknown): value is StatusCenterMenuAction {
  return (
    value === "refresh-data" ||
    value === "toggle-always-float" ||
    value === "toggle-avoid-fullscreen" ||
    value === "toggle-lock-position" ||
    value === "reset-position" ||
    value === "open-settings" ||
    value === "quit"
  );
}

function normalizeStatusCenterMenuAction(value: unknown): StatusCenterMenuAction | undefined {
  if (!isDesktopStatusMenuActionId(value)) {
    return undefined;
  }

  switch (value) {
    case "always-float":
      return "toggle-always-float";
    case "avoid-fullscreen":
      return "toggle-avoid-fullscreen";
    case "lock-position":
      return "toggle-lock-position";
    default:
      return isStatusCenterMenuAction(value) ? value : undefined;
  }
}

function isDesktopStatusMenuActionId(value: unknown): value is DesktopStatusMenuActionId {
  return (
    value === "refresh-data" ||
    value === "always-float" ||
    value === "avoid-fullscreen" ||
    value === "lock-position" ||
    value === "toggle-always-float" ||
    value === "toggle-avoid-fullscreen" ||
    value === "toggle-lock-position" ||
    value === "reset-position" ||
    value === "open-settings" ||
    value === "quit"
  );
}

function isDesktopStatusPreferences(
  value: unknown,
): value is DesktopStatusPreferencesPayload["preferences"] {
  return (
    isRecord(value) &&
    typeof value.alwaysFloat === "boolean" &&
    typeof value.avoidFullscreen === "boolean" &&
    typeof value.lockPosition === "boolean" &&
    (value.windowPosition === undefined ||
      value.windowPosition === null ||
      isDesktopStatusWindowPosition(value.windowPosition))
    // `language` is intentionally NOT part of the acceptance contract: an
    // unknown value drops just that field (mirroring the Rust remap-to-None)
    // instead of rejecting the whole settings payload.
  );
}

function isDesktopStatusLanguage(value: unknown): value is DesktopStatusLanguage {
  return value === "en" || value === "zh-CN";
}

function isDesktopStatusWindowPosition(value: unknown): value is DesktopStatusWindowPosition {
  return (
    isRecord(value) &&
    isI32(value.x) &&
    isI32(value.y) &&
    isI32(value.workAreaX) &&
    isI32(value.workAreaY) &&
    isU32(value.workAreaWidth) &&
    value.workAreaWidth > 0 &&
    isU32(value.workAreaHeight) &&
    value.workAreaHeight > 0 &&
    isU16(value.scaleFactorMilli) &&
    value.scaleFactorMilli > 0 &&
    value.scaleFactorMilli <= 65_535
  );
}

function isSafeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value);
}

function isI32(value: unknown): value is number {
  return isSafeInteger(value) && value >= -2_147_483_648 && value <= 2_147_483_647;
}

function isU32(value: unknown): value is number {
  return isSafeInteger(value) && value >= 0 && value <= 4_294_967_295;
}

function isU16(value: unknown): value is number {
  return isSafeInteger(value) && value >= 0 && value <= 65_535;
}
