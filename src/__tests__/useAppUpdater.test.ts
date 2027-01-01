import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppUpdater } from "../hooks/useAppUpdater";

const checkMock = vi.fn();
const relaunchMock = vi.fn();

vi.mock("@tauri-apps/plugin-updater", () => ({
  check: (...args: unknown[]) => checkMock(...args),
}));

vi.mock("@tauri-apps/plugin-process", () => ({
  relaunch: (...args: unknown[]) => relaunchMock(...args),
}));

describe("useAppUpdater", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    relaunchMock.mockResolvedValue(undefined);
  });

  it("checks once on startup when enabled and surfaces available update without auto-installing", async () => {
    const downloadAndInstall = vi.fn().mockResolvedValue(undefined);
    checkMock.mockResolvedValue({
      version: "1.10.0",
      currentVersion: "1.9.0",
      date: "2027-01-15T00:00:00Z",
      body: "Bug fixes and improvements",
      downloadAndInstall,
    });

    const { result } = renderHook(() =>
      useAppUpdater({ enabled: true, checkOnStartup: true, operationRunning: false }),
    );

    await waitFor(() => {
      expect(result.current.status).toBe("available");
    });
    expect(checkMock).toHaveBeenCalledTimes(1);
    expect(result.current.availableUpdate?.version).toBe("1.10.0");
    expect(downloadAndInstall).not.toHaveBeenCalled();
  });

  it("skips startup check when checkOnStartup is false", async () => {
    const { result } = renderHook(() =>
      useAppUpdater({ enabled: true, checkOnStartup: false, operationRunning: false }),
    );

    expect(result.current.status).toBe("idle");
    expect(checkMock).not.toHaveBeenCalled();
  });

  it("blocks downloadAndInstall while a catalog operation is running", async () => {
    const downloadAndInstall = vi.fn().mockResolvedValue(undefined);
    checkMock.mockResolvedValue({
      version: "1.10.0",
      currentVersion: "1.9.0",
      downloadAndInstall,
    });

    const { result } = renderHook(() =>
      useAppUpdater({ enabled: true, checkOnStartup: true, operationRunning: true }),
    );

    await waitFor(() => {
      expect(result.current.status).toBe("available");
    });

    await act(async () => {
      await result.current.downloadAndInstall();
    });

    expect(downloadAndInstall).not.toHaveBeenCalled();
    expect(relaunchMock).not.toHaveBeenCalled();
    expect(result.current.error).toMatch(/active catalog operation/i);
  });

  it("silently ignores startup network failures but surfaces errors on manual checks", async () => {
    checkMock.mockRejectedValue(new Error("network offline"));

    const { result } = renderHook(() =>
      useAppUpdater({ enabled: true, checkOnStartup: true, operationRunning: false }),
    );

    await waitFor(() => {
      expect(checkMock).toHaveBeenCalledTimes(1);
      expect(result.current.status).toBe("idle");
    });
    expect(result.current.error).toBeNull();

    await act(async () => {
      await result.current.checkForUpdates(true);
    });

    expect(result.current.status).toBe("error");
    expect(result.current.error).toMatch(/network offline/i);
  });
});
