import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CheckinModal } from "../components/checkout/CheckinModal";
import { TooltipProvider } from "../components/ui/tooltip";
import { api } from "../services/ipc";
import type { CatalogInfo } from "../types";

vi.mock("../services/ipc", () => ({
  api: {
    checkCheckinConflicts: vi.fn(),
    checkinCatalog: vi.fn(),
    pushGlobalPresets: vi.fn(),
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
  smart_previews_size_bytes: 0,
  nas_smart_previews_available: false,
  nas_smart_previews_size_bytes: 0,
  has_local_presets: false,
  is_locked: false,
  local_backup_count: 1,
  nas_backup_count: 1,
  pending_nas_push_count: 0,
  quarantined_files_exist: false,
  last_modified: "2026-12-20 10:00:00",
  checkout_status: {
    state: "CheckedOutHere",
    lease: {
      schema_version: 1,
      lease_id: "lease-123",
      catalog_name: "Travel",
      checked_out_by_id: "laptop-1",
      checked_out_by_name: "Travel-Laptop",
      checked_out_at: "2026-12-20T10:00:00Z",
      base_backup_filename: "Travel_backup_2026-12-19_100000.tar.zst",
      base_backup_blake3: "abc123",
      smart_previews_filename: null,
      smart_previews_blake3: null,
      note: null,
    },
  },
  is_nas_only: false,
};

describe("CheckinModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("gates submission behind override confirmation when NAS conflict exists", async () => {
    vi.mocked(api.checkCheckinConflicts).mockResolvedValue({
      has_conflict: true,
      base_backup_filename: "Travel_backup_2026-12-19_100000.tar.zst",
      newer_nas_backups: ["Travel_backup_2026-12-20_090000.tar.zst"],
    });
    vi.mocked(api.checkinCatalog).mockResolvedValue({
      catalog_name: "Travel",
      snapshot_report: {
        catalog_name: "Travel",
        local_backup_path: "D:\\Catalogs\\Travel\\Backups\\Travel_backup_2026-12-20_120000.tar.zst",
        nas_backup_path: "\\\\nas\\backups\\Travel\\Travel_backup_2026-12-20_120000.tar.zst",
        uncompressed_bytes: 45_000_000,
        compressed_bytes: 15_000_000,
        compression_ratio: 0.33,
        duration_seconds: 1.2,
        blake3_hash: "deadbeef",
        nas_replicated: true,
        warning: null,
      },
      last_checkin: {
        schema_version: 1,
        checked_in_by_id: "laptop-1",
        checked_in_by_name: "Travel-Laptop",
        checked_in_at: "2026-12-20T12:00:00Z",
        checkin_backup_filename: "Travel_backup_2026-12-20_120000.tar.zst",
        checkin_backup_blake3: "deadbeef",
      },
    });

    const onSuccess = vi.fn();
    render(
      <TooltipProvider>
        <CheckinModal
          catalog={mockCatalog}
          presetsStatus={null}
          onClose={vi.fn()}
          onSuccess={onSuccess}
        />
      </TooltipProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("Travel_backup_2026-12-20_090000.tar.zst")).toBeInTheDocument();
    });

    const overrideButton = screen.getByRole("button", { name: /Override & Check In/i });
    expect(overrideButton).toBeDisabled();

    const checkbox = screen.getByRole("checkbox");
    fireEvent.click(checkbox);
    expect(overrideButton).not.toBeDisabled();

    fireEvent.click(overrideButton);
    await waitFor(() => {
      expect(api.checkinCatalog).toHaveBeenCalledWith(
        expect.objectContaining({
          catalog_name: "Travel",
          force_overwrite: true,
        }),
        expect.any(Function),
      );
    });
    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalledTimes(1);
    });
  });

  it("shows preflight error when NAS lease verification fails", async () => {
    vi.mocked(api.checkCheckinConflicts).mockRejectedValue("NAS unreachable");

    render(
      <TooltipProvider>
        <CheckinModal
          catalog={mockCatalog}
          presetsStatus={null}
          onClose={vi.fn()}
          onSuccess={vi.fn()}
        />
      </TooltipProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("NAS unreachable")).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: /Check In Now/i })).toBeDisabled();
  });
});
