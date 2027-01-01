import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PullCheckinModal } from "../components/checkout/PullCheckinModal";
import { api } from "../services/ipc";
import type { CatalogInfo } from "../types";

vi.mock("../services/ipc", () => ({
  api: {
    pullCheckin: vi.fn(),
    cancelOperation: vi.fn(),
  },
}));

const pendingCatalog: CatalogInfo = {
  catalog_dir: "C:\\Catalogs\\Studio",
  catalog_name: "Studio",
  lrcat_file_path: "C:\\Catalogs\\Studio\\Studio.lrcat",
  lrcat_size_bytes: 50_000_000,
  lrcat_data_size_bytes: 0,
  preview_size_bytes: 0,
  smart_previews_size_bytes: 0,
  nas_smart_previews_available: false,
  nas_smart_previews_size_bytes: 0,
  has_local_presets: false,
  is_locked: false,
  local_backup_count: 1,
  nas_backup_count: 2,
  pending_nas_push_count: 0,
  quarantined_files_exist: false,
  last_modified: "2026-12-31T10:00:00Z",
  checkout_status: {
    state: "CheckinPendingPull",
    checkin: {
      schema_version: 1,
      checked_in_by_id: "laptop-1",
      checked_in_by_name: "Travel-Laptop",
      checked_in_at: "2026-12-31T09:00:00Z",
      checkin_backup_filename: "Studio_backup_2026-12-31_090000.tar.zst",
      checkin_backup_blake3: "deadbeef",
    },
  },
  is_nas_only: false,
};

describe("PullCheckinModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("allows cancelling an in-flight pull and displays the cancelled banner", async () => {
    let rejectPull: ((reason?: unknown) => void) | undefined;
    vi.mocked(api.pullCheckin).mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectPull = reject;
        }),
    );
    vi.mocked(api.cancelOperation).mockResolvedValue(true);

    render(<PullCheckinModal catalog={pendingCatalog} onClose={vi.fn()} onSuccess={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: /Pull Latest Now/i }));

    const cancelBtn = await screen.findByRole("button", { name: /Cancel Pull/i });
    expect(cancelBtn).toBeEnabled();
    fireEvent.click(cancelBtn);

    await waitFor(() => {
      expect(api.cancelOperation).toHaveBeenCalledTimes(1);
    });

    rejectPull?.("OPERATION_CANCELLED");

    await waitFor(() => {
      expect(screen.getByText(/Pull Cancelled/i)).toBeInTheDocument();
    });
  });
});
