import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PresetsSyncModal } from "../components/presets/PresetsSyncModal";
import { api } from "../services/ipc";
import type { BackupEntry, PresetsDiffSummary } from "../types";

vi.mock("../services/ipc", () => ({
  api: {
    pushGlobalPresets: vi.fn(),
    pullGlobalPresets: vi.fn(),
    listPresetsRollbacks: vi.fn(),
    restorePresetsRollback: vi.fn(),
    cancelOperation: vi.fn(),
  },
}));

const baseStatus: PresetsDiffSummary = {
  status: "Diverged",
  new_on_nas: ["CameraRaw/Settings/NewLook.xmp"],
  modified_on_nas: [],
  deleted_on_nas: [],
  new_locally: [],
  modified_locally: ["Lightroom/Export Presets/Web.lrtemplate"],
  deleted_locally: [],
  conflicts: ["CameraRaw/Settings/Shared.xmp"],
  nas_updated_by: "Studio-Desktop",
  nas_updated_at: "2026-12-19T12:00:00Z",
};

const mockRollbacks: BackupEntry[] = [
  {
    path: "C:\\Users\\Test\\AppData\\Roaming\\LightroomCatalogManager\\presets_backups\\presets_rollback_2026-12-19_120000.tar.zst",
    filename: "presets_rollback_2026-12-19_120000.tar.zst",
    created_at: "2026-12-19 12:00:00",
    size_bytes: 2048,
    blake3_available: true,
  },
];

describe("PresetsSyncModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.listPresetsRollbacks).mockResolvedValue(mockRollbacks);
  });

  it("disables Pull when Lightroom Classic is running and shows warning banner", () => {
    render(
      <PresetsSyncModal
        status={baseStatus}
        lightroomRunning={true}
        photoshopRunning={false}
        nasReachable={true}
        onStatusChanged={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText(/Lightroom Classic is currently running/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Pull & Merge from NAS/i })).toBeDisabled();
  });

  it("disables Pull and Rollback Restore when Photoshop is running", async () => {
    render(
      <PresetsSyncModal
        status={baseStatus}
        lightroomRunning={false}
        photoshopRunning={true}
        nasReachable={true}
        onStatusChanged={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText(/Photoshop is currently running/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Pull & Merge from NAS/i })).toBeDisabled();

    const rollbacksTab = screen.getByRole("tab", { name: /Local Rollbacks/i });
    fireEvent.mouseDown(rollbacksTab, { button: 0, ctrlKey: false });
    fireEvent.click(rollbacksTab);
    await waitFor(() => {
      expect(screen.getByText("presets_rollback_2026-12-19_120000.tar.zst")).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: /^Restore$/i })).toBeDisabled();
  });

  it("renders saved conflict files cleanly after a pull with conflicts", async () => {
    const onStatusChanged = vi.fn();
    vi.mocked(api.pullGlobalPresets).mockResolvedValue({
      applied_count: 1,
      deleted_count: 0,
      conflict_files: [
        "CameraRaw/Settings/Shared (Conflict - Studio-Desktop).xmp",
        "CameraRaw/Settings/Portrait (Conflict - Studio-Desktop).xmp",
      ],
      rollback_archive_path: "presets_rollback_2026-12-19_120000.tar.zst",
      nas_archive_filename: "presets_2026-12-19_120000.tar.zst",
      updated_at: "2026-12-19T12:05:00Z",
    });

    render(
      <PresetsSyncModal
        status={baseStatus}
        lightroomRunning={false}
        photoshopRunning={false}
        nasReachable={true}
        onStatusChanged={onStatusChanged}
        onClose={vi.fn()}
      />,
    );

    const pullBtn = screen.getByRole("button", { name: /Pull & Merge from NAS/i });
    expect(pullBtn).not.toBeDisabled();
    fireEvent.click(pullBtn);

    await waitFor(() => {
      expect(screen.getByText(/Conflict Copies Saved for Review \(2\)/i)).toBeInTheDocument();
    });

    expect(
      screen.getByText("CameraRaw/Settings/Shared (Conflict - Studio-Desktop).xmp"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("CameraRaw/Settings/Portrait (Conflict - Studio-Desktop).xmp"),
    ).toBeInTheDocument();
    expect(onStatusChanged).toHaveBeenCalledTimes(1);
  });
});
