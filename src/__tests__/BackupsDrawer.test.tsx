import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BackupsDrawer } from "../components/backups/BackupsDrawer";
import { TooltipProvider } from "../components/ui/tooltip";
import { api } from "../services/ipc";
import type { BackupFileMeta, CatalogInfo } from "../types";

vi.mock("../services/ipc", () => ({
  api: {
    getCatalogBackups: vi.fn(),
    getQuarantinedFiles: vi.fn(),
    evaluateRetention: vi.fn(),
    pruneBackups: vi.fn(),
    deleteQuarantine: vi.fn(),
    pushBackupToNas: vi.fn(),
    cancelOperation: vi.fn(),
  },
}));

const mockCatalog: CatalogInfo = {
  catalog_dir: "D:\\Catalogs\\Master",
  catalog_name: "Master",
  lrcat_file_path: "D:\\Catalogs\\Master\\Master.lrcat",
  lrcat_size_bytes: 50_000_000,
  lrcat_data_size_bytes: 10_000_000,
  preview_size_bytes: 200_000_000,
  smart_previews_size_bytes: 0,
  nas_smart_previews_available: false,
  nas_smart_previews_size_bytes: 0,
  has_local_presets: false,
  is_locked: false,
  local_backup_count: 2,
  nas_backup_count: 1,
  pending_nas_push_count: 1,
  quarantined_files_exist: false,
  last_modified: "2026-12-17 12:00:00",
  checkout_status: { state: "Available" },
  is_nas_only: false,
};

const mockBackups: BackupFileMeta[] = [
  {
    path: "D:\\Catalogs\\Master\\Backups\\Master_backup_2026-12-17_120000.tar.zst",
    filename: "Master_backup_2026-12-17_120000.tar.zst",
    created_at: "2026-12-17 12:00:00",
    size_bytes: 12_582_912,
    is_nas: false,
    on_nas: false,
    blake3_available: true,
  },
  {
    path: "D:\\Catalogs\\Master\\Backups\\Master_backup_2026-12-16_090000.tar.zst",
    filename: "Master_backup_2026-12-16_090000.tar.zst",
    created_at: "2026-12-16 09:00:00",
    size_bytes: 11_534_336,
    is_nas: false,
    on_nas: true,
    blake3_available: false,
  },
  {
    path: "\\\\nas\\backups\\Master\\Master_backup_2026-12-16_090000.tar.zst",
    filename: "Master_backup_2026-12-16_090000.tar.zst",
    created_at: "2026-12-16 09:00:00",
    size_bytes: 11_534_336,
    is_nas: true,
    on_nas: true,
    blake3_available: true,
  },
];

describe("BackupsDrawer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getCatalogBackups).mockResolvedValue(mockBackups);
    vi.mocked(api.getQuarantinedFiles).mockResolvedValue([]);
    vi.mocked(api.evaluateRetention).mockResolvedValue({
      catalog_dir: mockCatalog.catalog_dir,
      total_backups: 2,
      expired_candidates: [],
      bytes_reclaimable: 0,
    });
  });

  it("renders BLAKE3 verified only when blake3_available is true and Push to NAS only for local-only backups", async () => {
    render(
      <TooltipProvider>
        <BackupsDrawer
          catalog={mockCatalog}
          retentionLimit={3}
          nasReachable={true}
          onClose={vi.fn()}
          onRestoreFromBackup={vi.fn()}
          onDataChanged={vi.fn()}
        />
      </TooltipProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("Discovered Archives (3)")).toBeInTheDocument();
    });

    // Two backups have blake3_available: true, one has false
    expect(screen.getAllByText("BLAKE3 verified")).toHaveLength(2);
    expect(screen.getAllByText("No checksum")).toHaveLength(1);

    // Only the first backup is local-only (!is_nas && !on_nas)
    expect(screen.getAllByRole("button", { name: /Push to NAS/i })).toHaveLength(1);
    expect(screen.getAllByText("Local only")).toHaveLength(1);
  });

  it("passes the exact clicked archive path to onRestoreFromBackup", async () => {
    const onRestoreFromBackup = vi.fn();
    const onClose = vi.fn();

    render(
      <TooltipProvider>
        <BackupsDrawer
          catalog={mockCatalog}
          retentionLimit={3}
          nasReachable={true}
          onClose={onClose}
          onRestoreFromBackup={onRestoreFromBackup}
          onDataChanged={vi.fn()}
        />
      </TooltipProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("Discovered Archives (3)")).toBeInTheDocument();
    });

    const restoreButtons = screen.getAllByRole("button", { name: "Restore this backup" });
    expect(restoreButtons).toHaveLength(3);

    fireEvent.click(restoreButtons[1]);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onRestoreFromBackup).toHaveBeenCalledWith(mockBackups[1].path);
  });
});
