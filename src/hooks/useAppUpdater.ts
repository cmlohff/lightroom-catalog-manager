import { relaunch } from "@tauri-apps/plugin-process";
import { check, type DownloadEvent, type Update } from "@tauri-apps/plugin-updater";
import { useCallback, useEffect, useRef, useState } from "react";
import { formatIpcError } from "../lib/errors";

export type UpdaterStatus =
  "idle" | "checking" | "available" | "upToDate" | "downloading" | "installing" | "error";

export interface AvailableUpdateInfo {
  version: string;
  currentVersion: string;
  date?: string;
  body?: string;
}

export interface UpdaterDownloadProgress {
  downloadedBytes: number;
  totalBytes: number | null;
  percent: number | null;
}

export interface AppUpdaterState {
  status: UpdaterStatus;
  availableUpdate: AvailableUpdateInfo | null;
  progress: UpdaterDownloadProgress | null;
  error: string | null;
  checkForUpdates: (manual?: boolean) => Promise<boolean>;
  downloadAndInstall: () => Promise<void>;
}

interface UseAppUpdaterOptions {
  enabled: boolean;
  checkOnStartup: boolean;
  operationRunning: boolean;
}

export function useAppUpdater({
  enabled,
  checkOnStartup,
  operationRunning,
}: UseAppUpdaterOptions): AppUpdaterState {
  const [status, setStatus] = useState<UpdaterStatus>("idle");
  const [availableUpdate, setAvailableUpdate] = useState<AvailableUpdateInfo | null>(null);
  const [progress, setProgress] = useState<UpdaterDownloadProgress | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pendingUpdateRef = useRef<Update | null>(null);
  const startupCheckedRef = useRef(false);
  const inFlightRef = useRef(false);

  const checkForUpdates = useCallback(async (manual = false): Promise<boolean> => {
    if (inFlightRef.current) return false;
    inFlightRef.current = true;
    setStatus("checking");
    setError(null);

    try {
      const update = await check();
      if (update) {
        pendingUpdateRef.current = update;
        setAvailableUpdate({
          version: update.version,
          currentVersion: update.currentVersion,
          date: update.date,
          body: update.body,
        });
        setStatus("available");
        return true;
      }

      pendingUpdateRef.current = null;
      setAvailableUpdate(null);
      setStatus(manual ? "upToDate" : "idle");
      return false;
    } catch (err: unknown) {
      const message = formatIpcError(err, "Unable to check for updates");
      if (manual) {
        setError(message);
        setStatus("error");
      } else {
        console.warn("Startup update check skipped:", message);
        setStatus("idle");
      }
      return false;
    } finally {
      inFlightRef.current = false;
    }
  }, []);

  useEffect(() => {
    if (!enabled || !checkOnStartup || startupCheckedRef.current) return;
    startupCheckedRef.current = true;
    void checkForUpdates(false);
  }, [enabled, checkOnStartup, checkForUpdates]);

  const downloadAndInstall = useCallback(async () => {
    if (operationRunning) {
      setError("Wait for the active catalog operation to finish before installing an update.");
      return;
    }

    const update = pendingUpdateRef.current;
    if (!update) {
      setError("No pending update is loaded. Check for updates first.");
      setStatus("error");
      return;
    }

    setStatus("downloading");
    setError(null);
    let totalBytes: number | null = null;
    let downloadedBytes = 0;
    setProgress({ downloadedBytes: 0, totalBytes: null, percent: null });

    try {
      await update.downloadAndInstall((event: DownloadEvent) => {
        if (event.event === "Started") {
          totalBytes = event.data.contentLength ?? null;
          downloadedBytes = 0;
          setProgress({ downloadedBytes: 0, totalBytes, percent: totalBytes ? 0 : null });
        } else if (event.event === "Progress") {
          downloadedBytes += event.data.chunkLength;
          const percent =
            totalBytes && totalBytes > 0
              ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100))
              : null;
          setProgress({ downloadedBytes, totalBytes, percent });
        } else if (event.event === "Finished") {
          setStatus("installing");
          setProgress({
            downloadedBytes: totalBytes ?? downloadedBytes,
            totalBytes,
            percent: 100,
          });
        }
      });

      await relaunch();
    } catch (err: unknown) {
      setError(formatIpcError(err, "Failed to download or install update"));
      setStatus("error");
    }
  }, [operationRunning]);

  return {
    status,
    availableUpdate,
    progress,
    error,
    checkForUpdates,
    downloadAndInstall,
  };
}
