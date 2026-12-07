import { getTauriInvoke, type TauriInvoke } from "../tauri/tauriRuntime";

const DISMISS_NOTIFICATION_COMMAND = "dismiss_notification";

/** System notification dismissal reports failure until native control is available. */
export async function dismissNotification(
  invoke: TauriInvoke | undefined = getTauriInvoke(),
): Promise<{ success: boolean } | undefined> {
  if (!invoke) {
    return undefined;
  }
  try {
    const result = await invoke(DISMISS_NOTIFICATION_COMMAND);
    if (
      typeof result === "object" &&
      result !== null &&
      typeof (result as Record<string, unknown>).success === "boolean"
    ) {
      return { success: (result as Record<string, unknown>).success as boolean };
    }
    return { success: false };
  } catch {
    return { success: false };
  }
}
