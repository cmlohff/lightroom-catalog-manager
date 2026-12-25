import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RestoreModal } from "../components/RestoreModal";
import { api } from "../services/ipc";
import type { BackupFileMeta, CatalogInfo, ProgressEvent } from "../types";

vi.mock("../services/ipc", () => ({
  api: {
    getCatalogBackups: vi.fn(),
    restoreSnapshot: vi.fn(),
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
  pending_nas_push_count: 0,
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
    on_nas: true,
    blake3_available: true,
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

describe("RestoreModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getCatalogBackups).mockResolvedValue(mockBackups);
  });

  it("pre-selects initialBackupPath and submits that backup on restore", async () => {
    vi.mocked(api.restoreSnapshot).mockResolvedValue({
      catalog_name: "Master",
      restored_files: ["Master.lrcat"],
      quarantined_files: ["Master.lrcat.quarantined_2026-12-24_120000"],
      integrity_verified: true,
      lrcat_verified: true,
      data_store_verified: true,
      data_file_count: 1,
      blake3_verified: true,
      warning: null,
    });
    const onSuccess = vi.fn();

    render(
      <RestoreModal
        catalog={mockCatalog}
        initialBackupPath={mockBackups[1].path}
        onClose={vi.fn()}
        onSuccess={onSuccess}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(mockBackups[1].filename)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Restore Selected Backup/i }));

    await waitFor(() => {
      expect(api.restoreSnapshot).toHaveBeenCalledWith(
        expect.objectContaining({
          backup_file_path: mockBackups[1].path,
          catalog_dir: mockCatalog.catalog_dir,
          catalog_name: mockCatalog.catalog_name,
        }),
        expect.any(Function),
      );
    });
    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalledTimes(1);
    });
  });

  it("shows formatted error when restore fails", async () => {
    vi.mocked(api.restoreSnapshot).mockRejectedValue("SQLite integrity check failed");

    render(<RestoreModal catalog={mockCatalog} onClose={vi.fn()} onSuccess={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText(mockBackups[0].filename)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Restore Selected Backup/i }));

    await waitFor(() => {
      expect(screen.getByText("Restoration Failed")).toBeInTheDocument();
    });
    expect(screen.getByText("SQLite integrity check failed")).toBeInTheDocument();
  });

  it("locks dismissal and disables cancel during Promoting phase", async () => {
    let onProgressRef: ((e: ProgressEvent) => void) | undefined;
    let rejectFn: ((reason?: unknown) => void) | undefined;
    const onRunningChange = vi.fn();
    const onClose = vi.fn();

    vi.mocked(api.restoreSnapshot).mockImplementation((_req, onProgress) => {
      onProgressRef = onProgress;
      return new Promise((_resolve, reject) => {
        rejectFn = reject;
      });
    });

    render(
      <RestoreModal
        catalog={mockCatalog}
        onRunningChange={onRunningChange}
        onClose={onClose}
        onSuccess={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(mockBackups[0].filename)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Restore Selected Backup/i }));

    await waitFor(() => {
      expect(onRunningChange).toHaveBeenCalledWith(true);
    });

    act(() => {
      onProgressRef?.({
        phase: "Promoting",
        bytes_processed: 100,
        total_bytes: 100,
        rate_mb_s: 50,
        message: "Swapping live catalog files...",
      });
    });

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Finalizing/i })).toBeDisabled();
    });
    expect(onClose).not.toHaveBeenCalled();

    act(() => {
      rejectFn?.("OPERATION_CANCELLED");
    });
    await waitFor(() => {
      expect(screen.getByText(/Cancelled — temporary files cleaned up/i)).toBeInTheDocument();
    });
    expect(onRunningChange).toHaveBeenLastCalledWith(false);
  });
});
