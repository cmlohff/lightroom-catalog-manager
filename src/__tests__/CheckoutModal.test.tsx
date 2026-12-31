import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CheckoutModal } from "../components/checkout/CheckoutModal";
import { api } from "../services/ipc";
import type { BackupFileMeta, CatalogInfo } from "../types";

vi.mock("../services/ipc", () => ({
  api: {
    getCatalogBackups: vi.fn(),
    checkoutCatalog: vi.fn(),
    pullGlobalPresets: vi.fn(),
    cancelOperation: vi.fn(),
  },
}));

const mockCatalog: CatalogInfo = {
  catalog_dir: "",
  catalog_name: "Travel",
  lrcat_file_path: "",
  lrcat_size_bytes: 0,
  lrcat_data_size_bytes: 0,
  preview_size_bytes: 0,
  smart_previews_size_bytes: 0,
  nas_smart_previews_available: true,
  nas_smart_previews_size_bytes: 15_000_000,
  has_local_presets: false,
  is_locked: false,
  local_backup_count: 0,
  nas_backup_count: 1,
  pending_nas_push_count: 0,
  quarantined_files_exist: false,
  last_modified: "2026-12-20 10:00:00",
  checkout_status: { state: "Available" },
  is_nas_only: true,
};

const mockNasBackup: BackupFileMeta = {
  path: "\\\\nas\\backups\\Travel\\Travel_backup_2026-12-20_100000.tar.zst",
  filename: "Travel_backup_2026-12-20_100000.tar.zst",
  created_at: "2026-12-20 10:00:00",
  size_bytes: 8_000_000,
  is_nas: true,
  on_nas: true,
  blake3_available: true,
};

describe("CheckoutModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getCatalogBackups).mockResolvedValue([mockNasBackup]);
  });

  it("disables checkout when no NAS backup is found", async () => {
    vi.mocked(api.getCatalogBackups).mockResolvedValue([]);

    render(
      <CheckoutModal
        catalog={mockCatalog}
        presetsStatus={null}
        photoshopRunning={false}
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(api.getCatalogBackups).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByRole("button", { name: /Check Out Now/i })).toBeDisabled();
  });

  it("runs checkout with Smart Previews and shows error if checkout fails", async () => {
    vi.mocked(api.checkoutCatalog).mockRejectedValue("Lease already held by another machine");

    render(
      <CheckoutModal
        catalog={mockCatalog}
        presetsStatus={null}
        photoshopRunning={false}
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Check Out Now/i })).not.toBeDisabled();
    });

    fireEvent.click(screen.getByRole("button", { name: /Check Out Now/i }));

    await waitFor(() => {
      expect(api.checkoutCatalog).toHaveBeenCalledWith(
        expect.objectContaining({
          catalog_name: "Travel",
          include_smart_previews: true,
        }),
        expect.any(Function),
      );
    });
    await waitFor(() => {
      expect(screen.getByText("Checkout Failed")).toBeInTheDocument();
    });
    expect(screen.getByText("Lease already held by another machine")).toBeInTheDocument();
  });
});
