import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ForceReleaseModal } from "../components/checkout/ForceReleaseModal";
import { PullCheckinModal } from "../components/checkout/PullCheckinModal";
import type { CatalogInfo, PullCheckinReport } from "../types";

const pullCheckinMock = vi.fn();
const forceReleaseLeaseMock = vi.fn();

vi.mock("../services/ipc", () => ({
  api: {
    pullCheckin: (...args: unknown[]) => pullCheckinMock(...args),
    forceReleaseLease: (...args: unknown[]) => forceReleaseLeaseMock(...args),
    cancelOperation: vi.fn(),
  },
}));

const pendingPullCatalog: CatalogInfo = {
  catalog_name: "RoadTrip-2026",
  catalog_dir: "C:\\Lightroom Catalogs\\RoadTrip-2026",
  lrcat_file_path: "C:\\Lightroom Catalogs\\RoadTrip-2026\\RoadTrip-2026.lrcat",
  lrcat_size_bytes: 25_000_000,
  lrcat_data_size_bytes: 5_000_000,
  preview_size_bytes: 100_000_000,
  smart_previews_size_bytes: 0,
  nas_smart_previews_available: false,
  nas_smart_previews_size_bytes: 0,
  has_local_presets: false,
  is_locked: false,
  local_backup_count: 1,
  nas_backup_count: 2,
  pending_nas_push_count: 0,
  quarantined_files_exist: false,
  last_modified: "2026-12-30T14:00:00Z",
  is_nas_only: false,
  checkout_status: {
    state: "CheckinPendingPull",
    checkin: {
      schema_version: 1,
      checked_in_by_id: "laptop-1",
      checked_in_by_name: "TRAVEL-LAPTOP",
      checked_in_at: "2026-12-30T14:00:00Z",
      checkin_backup_filename: "RoadTrip-2026_backup_2026-12-30_140000.tar.zst",
      checkin_backup_blake3: "deadbeef",
    },
  },
};

const elsewhereCatalog: CatalogInfo = {
  ...pendingPullCatalog,
  checkout_status: {
    state: "CheckedOutElsewhere",
    lease: {
      schema_version: 1,
      lease_id: "lease-99",
      catalog_name: "RoadTrip-2026",
      checked_out_by_id: "laptop-1",
      checked_out_by_name: "TRAVEL-LAPTOP",
      checked_out_at: "2026-12-29T10:00:00Z",
      base_backup_filename: "RoadTrip-2026_backup.tar.zst",
      base_backup_blake3: "deadbeef",
      smart_previews_filename: null,
      smart_previews_blake3: null,
      note: null,
    },
  },
};

describe("Lease recovery modals", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("PullCheckinModal invokes pullCheckin IPC and displays success banner", async () => {
    const report: PullCheckinReport = {
      catalog_name: "RoadTrip-2026",
      restore_report: {
        catalog_name: "RoadTrip-2026",
        restored_files: ["RoadTrip-2026.lrcat"],
        quarantined_files: ["RoadTrip-2026.lrcat.quarantined_2026-12-31"],
        integrity_verified: true,
        lrcat_verified: true,
        data_store_verified: true,
        data_file_count: 1,
        blake3_verified: true,
        warning: null,
      },
      last_checkin: {
        schema_version: 1,
        checked_in_by_id: "laptop-1",
        checked_in_by_name: "TRAVEL-LAPTOP",
        checked_in_at: "2026-12-30T14:00:00Z",
        checkin_backup_filename: "RoadTrip-2026_backup_2026-12-30_140000.tar.zst",
        checkin_backup_blake3: "deadbeef",
      },
    };
    pullCheckinMock.mockResolvedValue(report);
    const onSuccess = vi.fn();

    render(
      <PullCheckinModal catalog={pendingPullCatalog} onClose={vi.fn()} onSuccess={onSuccess} />,
    );

    expect(screen.getByText("TRAVEL-LAPTOP")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Pull Latest Now/i }));

    await waitFor(() => {
      expect(pullCheckinMock).toHaveBeenCalledWith(
        expect.objectContaining({
          catalog_name: "RoadTrip-2026",
          catalog_dir: pendingPullCatalog.catalog_dir,
        }),
        expect.any(Function),
      );
    });

    expect(await screen.findByText(/Catalog Updated to Latest Check-In/i)).toBeInTheDocument();
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it("ForceReleaseModal requires exact catalog name before invoking forceReleaseLease", async () => {
    forceReleaseLeaseMock.mockResolvedValue(undefined);
    const onSuccess = vi.fn();
    const onClose = vi.fn();

    render(
      <ForceReleaseModal catalog={elsewhereCatalog} onClose={onClose} onSuccess={onSuccess} />,
    );

    const releaseBtn = screen.getByRole("button", { name: /Force Release Lease/i });
    expect(releaseBtn).toBeDisabled();

    const input = screen.getByPlaceholderText("RoadTrip-2026");
    fireEvent.change(input, { target: { value: "RoadTrip-2026" } });
    expect(releaseBtn).toBeEnabled();

    fireEvent.click(releaseBtn);
    await waitFor(() => {
      expect(forceReleaseLeaseMock).toHaveBeenCalledWith("RoadTrip-2026");
    });
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
