import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SnapshotModal } from "../components/snapshot/SnapshotModal";
import { TooltipProvider } from "../components/ui/tooltip";
import { api } from "../services/ipc";
import type { CatalogInfo, ProgressEvent } from "../types";

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(),
}));

vi.mock("../services/ipc", () => ({
  api: {
    createSnapshot: vi.fn(),
    prepareTravelBundle: vi.fn(),
    cancelOperation: vi.fn(),
  },
}));

const mockCatalog: CatalogInfo = {
  catalog_dir: "D:\\Catalogs\\Travel",
  catalog_name: "Travel",
  lrcat_file_path: "D:\\Catalogs\\Travel\\Travel.lrcat",
  lrcat_size_bytes: 40_000_000,
  lrcat_data_size_bytes: 5_000_000,
  preview_size_bytes: 100_000_000,
  smart_previews_size_bytes: 20_000_000,
  nas_smart_previews_available: false,
  nas_smart_previews_size_bytes: 0,
  has_local_presets: true,
  is_locked: false,
  local_backup_count: 1,
  nas_backup_count: 0,
  pending_nas_push_count: 1,
  quarantined_files_exist: false,
  last_modified: "2026-12-20 10:00:00",
  checkout_status: { state: "Available" },
  is_nas_only: false,
};

describe("SnapshotModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("defaults replicate_to_nas to false when NAS is offline", async () => {
    vi.mocked(api.createSnapshot).mockResolvedValue({
      catalog_name: "Travel",
      local_backup_path: "D:\\Catalogs\\Travel\\Backups\\Travel_backup.tar.zst",
      nas_backup_path: null,
      uncompressed_bytes: 45_000_000,
      compressed_bytes: 15_000_000,
      compression_ratio: 0.33,
      duration_seconds: 1.5,
      blake3_hash: "abcdef123456",
      nas_replicated: false,
      warning: null,
    });

    render(
      <TooltipProvider>
        <SnapshotModal
          catalog={mockCatalog}
          nasReachable={false}
          nasPath=""
          onClose={vi.fn()}
          onSuccess={vi.fn()}
        />
      </TooltipProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: /Start Snapshot/i }));

    await waitFor(() => {
      expect(api.createSnapshot).toHaveBeenCalledWith(
        expect.objectContaining({
          catalog_dir: mockCatalog.catalog_dir,
          replicate_to_nas: false,
        }),
        expect.any(Function),
      );
    });
  });

  it("tracks progress events and supports cancelling an active snapshot", async () => {
    let onProgressRef: ((e: ProgressEvent) => void) | undefined;
    let rejectFn: ((reason?: unknown) => void) | undefined;
    const onRunningChange = vi.fn();

    vi.mocked(api.createSnapshot).mockImplementation((_req, onProgress) => {
      onProgressRef = onProgress;
      return new Promise((_resolve, reject) => {
        rejectFn = reject;
      });
    });
    vi.mocked(api.cancelOperation).mockResolvedValue(true);

    render(
      <TooltipProvider>
        <SnapshotModal
          catalog={mockCatalog}
          nasReachable={true}
          nasPath="\\\\nas\\backups"
          onRunningChange={onRunningChange}
          onClose={vi.fn()}
          onSuccess={vi.fn()}
        />
      </TooltipProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: /Start Snapshot/i }));

    await waitFor(() => {
      expect(onRunningChange).toHaveBeenCalledWith(true);
    });

    act(() => {
      onProgressRef?.({
        phase: "Compressing",
        bytes_processed: 50,
        total_bytes: 100,
        rate_mb_s: 12.5,
        message: "Compressing catalog database...",
      });
    });

    await waitFor(() => {
      expect(screen.getByText("Compressing catalog database...")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /^Cancel$/i }));
    await waitFor(() => {
      expect(api.cancelOperation).toHaveBeenCalledTimes(1);
    });

    act(() => {
      rejectFn?.("OPERATION_CANCELLED");
    });
    await waitFor(() => {
      expect(screen.getByText(/Cancelled — temporary files cleaned up/i)).toBeInTheDocument();
    });
    expect(onRunningChange).toHaveBeenLastCalledWith(false);
  });

  it("displays an error alert when snapshot fails", async () => {
    vi.mocked(api.createSnapshot).mockRejectedValue("Database is locked by Lightroom");

    render(
      <TooltipProvider>
        <SnapshotModal
          catalog={mockCatalog}
          nasReachable={true}
          nasPath="\\\\nas\\backups"
          onClose={vi.fn()}
          onSuccess={vi.fn()}
        />
      </TooltipProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: /Start Snapshot/i }));

    await waitFor(() => {
      expect(screen.getByText("Snapshot Aborted")).toBeInTheDocument();
    });
    expect(screen.getByText("Database is locked by Lightroom")).toBeInTheDocument();
  });
});
