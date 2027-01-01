import { useEffect } from "react";

const WINDOW_MAXIMIZED_KEY = "lcm_window_maximized";
const WINDOW_SIZE_KEY = "lcm_window_size";

/**
 * Restores persisted window size/maximize state on mount and persists subsequent
 * resize events (debounced 300ms) while caching the `@tauri-apps/api/window` import.
 */
export function useWindowGeometry() {
  useEffect(() => {
    let windowModulePromise: Promise<typeof import("@tauri-apps/api/window")> | null = null;
    const getWindowModule = () => {
      if (!windowModulePromise) {
        windowModulePromise = import("@tauri-apps/api/window");
      }
      return windowModulePromise;
    };

    getWindowModule().then(async ({ getCurrentWindow, LogicalSize }) => {
      try {
        const appWindow = getCurrentWindow();
        const savedMaximized = localStorage.getItem(WINDOW_MAXIMIZED_KEY);
        if (savedMaximized === "true") {
          await appWindow.maximize();
        } else {
          const saved = localStorage.getItem(WINDOW_SIZE_KEY);
          if (saved) {
            const { width, height } = JSON.parse(saved);
            if (width >= 960 && height >= 650) {
              await appWindow.setSize(new LogicalSize(width, height));
            }
          }
        }
      } catch {}
    });

    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    const handleResize = () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(async () => {
        try {
          const { getCurrentWindow } = await getWindowModule();
          const appWindow = getCurrentWindow();
          const isMax = await appWindow.isMaximized();
          localStorage.setItem(WINDOW_MAXIMIZED_KEY, isMax ? "true" : "false");
          if (!isMax) {
            localStorage.setItem(
              WINDOW_SIZE_KEY,
              JSON.stringify({ width: window.innerWidth, height: window.innerHeight }),
            );
          }
        } catch {
          localStorage.setItem(
            WINDOW_SIZE_KEY,
            JSON.stringify({ width: window.innerWidth, height: window.innerHeight }),
          );
        }
      }, 300);
    };

    window.addEventListener("resize", handleResize);
    return () => {
      window.removeEventListener("resize", handleResize);
      clearTimeout(resizeTimer);
    };
  }, []);
}
