import { useEffect } from "react";
import type { AppSettings } from "../types";

/**
 * Polls `checkEnvironment` every `intervalMs` while the window is visible,
 * pausing automatically when `document.hidden` is true and refreshing immediately
 * upon returning to visibility.
 */
export function useEnvironmentPolling(
  settings: AppSettings | null,
  checkEnvironment: (nasPath?: string) => Promise<void>,
  intervalMs = 4000,
) {
  useEffect(() => {
    if (!settings) return;
    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;

    const scheduleNext = () => {
      if (cancelled) return;
      timerId = setTimeout(async () => {
        if (cancelled) return;
        if (!document.hidden) {
          await checkEnvironment(settings.nas_target_path);
        }
        scheduleNext();
      }, intervalMs);
    };

    const handleVisibilityChange = () => {
      if (!document.hidden && !cancelled) {
        void checkEnvironment(settings.nas_target_path);
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    scheduleNext();

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      if (timerId !== null) {
        clearTimeout(timerId);
      }
    };
  }, [settings, checkEnvironment, intervalMs]);
}
