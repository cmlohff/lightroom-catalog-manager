import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import type { AppSettings, CatalogInfo, EnvironmentStatus, PresetsDiffSummary } from "../types";

const getSettingsMock = vi.fn();
const checkEnvironmentMock = vi.fn();
const scanCatalogsMock = vi.fn();
const getPresetsSyncStatusMock = vi.fn();
const applyWindowThemeMock = vi.fn();

vi.mock("@number-flow/react", () => ({
  default: ({ value }: { value: number }) => <span>{value}</span>,
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn().mockResolvedValue(() => {}),
}));

vi.mock("@tauri-apps/plugin-updater", () => ({
  check: vi.fn().mockResolvedValue(null),
}));

vi.mock("@tauri-apps/plugin-process", () => ({
  relaunch: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../services/ipc", () => ({
  api: {
    getSettings: (...args: unknown[]) => getSettingsMock(...args),
    checkEnvironment: (...args: unknown[]) => checkEnvironmentMock(...args),
    scanCatalogs: (...args: unknown[]) => scanCatalogsMock(...args),
    getPresetsSyncStatus: (...args: unknown[]) => getPresetsSyncStatusMock(...args),
    applyWindowTheme: (...args: unknown[]) => applyWindowThemeMock(...args),
    getLogsDir: vi.fn().mockResolvedValue("C:\\Logs"),
    getRecentLogs: vi.fn().mockResolvedValue([]),
  },
}));

const mockSettings: AppSettings = {
  scan_root: "C:\\Lightroom Catalogs",
  nas_target_path: "\\\\nas\\photos\\backups",
  retention_count: 3,
  zstd_compression_level: 3,
  auto_prune_after_snapshot: false,
  dark_mode: true,
  theme_preset: "darkroom",
  theme_mode: "dark",
  machine_id: "desktop-1",
  machine_name: "DESKTOP-MAIN",
  sync_presets_include_modules: false,
  backup_machine_preferences: false,
  presets_retention_count: 5,
  nas_photo_root: "Z:\\Photos",
  travel_ssd_photo_root: "E:\\TravelPhotos",
  media_transfer_workers: 4,
  check_for_updates_on_startup: true,
  tray_enabled: false,
  launch_at_login: false,
  notify_on_lightroom_exit: true,
  notify_on_nas_reconnect: true,
};

const mockEnv: EnvironmentStatus = {
  lightroom_running: false,
  photoshop_running: false,
  nas_reachable: true,
  nas_resolved_path: "\\\\nas\\photos\\backups",
  local_free_space_bytes: 500_000_000_000,
  nas_free_space_bytes: 2_000_000_000_000,
};

const mockCatalog: CatalogInfo = {
  catalog_name: "Master-2026",
  catalog_dir: "C:\\Lightroom Catalogs\\Master-2026",
  lrcat_file_path: "C:\\Lightroom Catalogs\\Master-2026\\Master-2026.lrcat",
  lrcat_size_bytes: 40_000_000,
  lrcat_data_size_bytes: 8_000_000,
  preview_size_bytes: 250_000_000,
  smart_previews_size_bytes: 0,
  nas_smart_previews_available: false,
  nas_smart_previews_size_bytes: 0,
  has_local_presets: false,
  is_locked: false,
  local_backup_count: 2,
  nas_backup_count: 2,
  pending_nas_push_count: 0,
  quarantined_files_exist: false,
  last_modified: "2026-12-30T10:00:00Z",
  is_nas_only: false,
  checkout_status: { state: "Available" },
};

const mockPresetsDiff: PresetsDiffSummary = {
  status: "Synced",
  new_on_nas: [],
  modified_on_nas: [],
  deleted_on_nas: [],
  new_locally: [],
  modified_locally: [],
  deleted_locally: [],
  conflicts: [],
  nas_updated_by: "DESKTOP-MAIN",
  nas_updated_at: "2026-12-30T10:00:00Z",
};

describe("App", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getSettingsMock.mockResolvedValue(mockSettings);
    checkEnvironmentMock.mockResolvedValue(mockEnv);
    scanCatalogsMock.mockResolvedValue([mockCatalog]);
    getPresetsSyncStatusMock.mockResolvedValue(mockPresetsDiff);
    applyWindowThemeMock.mockResolvedValue(undefined);
  });

  it("loads settings, scans catalogs, and opens the Snapshot dialog from a catalog card", async () => {
    render(<App />);

    expect(await screen.findByText("Master-2026")).toBeInTheDocument();
    expect(getSettingsMock).toHaveBeenCalledTimes(1);
    expect(scanCatalogsMock).toHaveBeenCalledWith("C:\\Lightroom Catalogs");

    fireEvent.click(screen.getByRole("button", { name: /Snapshot Now/i }));

    await waitFor(() => {
      expect(screen.getByText(/Create Verified Snapshot/i)).toBeInTheDocument();
    });
  });
});
