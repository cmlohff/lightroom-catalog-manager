import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TravelMediaModal } from "../components/media/TravelMediaModal";
import { api } from "../services/ipc";
import type { CatalogInfo, CatalogMediaSummary } from "../types";

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(),
}));

vi.mock("../services/ipc", () => ({
  api: {
    inspectCatalogMedia: vi.fn(),
    stageCatalogMedia: vi.fn(),
    syncCatalogMediaToNas: vi.fn(),
    cancelOperation: vi.fn(),
  },
}));

const sampleCatalog: CatalogInfo = {
  catalog_dir: "D:\\Catalogs\\TravelTest",
  catalog_name: "TravelTest",
  lrcat_file_path: "D:\\Catalogs\\TravelTest\\TravelTest.lrcat",
  lrcat_size_bytes: 1024 * 1024,
  lrcat_data_size_bytes: 0,
  preview_size_bytes: 0,
  smart_previews_size_bytes: 0,
  nas_smart_previews_available: false,
  nas_smart_previews_size_bytes: 0,
  has_local_presets: false,
  is_locked: false,
  local_backup_count: 1,
  nas_backup_count: 1,
  pending_nas_push_count: 0,
  quarantined_files_exist: false,
  last_modified: "2026-12-31T12:00:00Z",
  checkout_status: { state: "Available" },
  is_nas_only: false,
};

const sampleSummary: CatalogMediaSummary = {
  catalog_name: "TravelTest",
  source: "local_lrcat",
  nas_photo_root: "Z:\\Photos",
  ssd_photo_root: "E:\\Photos",
  nas_root_reachable: true,
  ssd_root_reachable: true,
  ssd_free_bytes: 50 * 1024 * 1024 * 1024,
  nas_free_bytes: 500 * 1024 * 1024 * 1024,
  folders: [
    {
      relative_path: "2026/2026-03-13_Backyard/raw",
      root_location: "Nas",
      file_count: 12,
      total_bytes: 500 * 1024 * 1024,
      already_at_dest_count: 0,
      already_at_dest_bytes: 0,
      missing_at_dest_count: 12,
      missing_at_dest_bytes: 500 * 1024 * 1024,
      unreferenced_nas_count: 0,
    },
    {
      relative_path: "2026/2026-07-04_RoadTrip/raw",
      root_location: "Ssd",
      file_count: 8,
      total_bytes: 320 * 1024 * 1024,
      already_at_dest_count: 0,
      already_at_dest_bytes: 0,
      missing_at_dest_count: 8,
      missing_at_dest_bytes: 320 * 1024 * 1024,
      unreferenced_nas_count: 2,
    },
  ],
  has_nas_folders: true,
  has_ssd_folders: true,
  total_files_to_return_to_nas: 8,
  total_bytes_to_return_to_nas: 320 * 1024 * 1024,
  total_unreferenced_nas_files: 2,
  warning: null,
};

describe("TravelMediaModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.inspectCatalogMedia).mockResolvedValue(sampleSummary);
    vi.mocked(api.stageCatalogMedia).mockResolvedValue({
      catalog_name: "TravelTest",
      folders_staged: 1,
      files_copied: 12,
      files_skipped: 0,
      bytes_copied: 500 * 1024 * 1024,
      roots_remapped: 1,
      pre_remap_backup_path: "D:\\Catalogs\\TravelTest\\Backups\\pre_remap",
      verified_blake3: false,
      warning: null,
    });
  });

  it("lists NAS shoot folders and stages selected folders to Travel SSD", async () => {
    const onSuccess = vi.fn();

    render(
      <TravelMediaModal
        catalog={sampleCatalog}
        defaultSsdRoot={"E:\\Photos"}
        onClose={vi.fn()}
        onSuccess={onSuccess}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("2026/2026-03-13_Backyard/raw")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Select All/i }));

    const stageBtn = screen.getByRole("button", { name: /Stage 1 Folder\(s\) & Remap/i });
    expect(stageBtn).toBeEnabled();
    fireEvent.click(stageBtn);

    await waitFor(() => {
      expect(api.stageCatalogMedia).toHaveBeenCalledWith(
        expect.objectContaining({
          catalog_name: "TravelTest",
          selected_folders: ["2026/2026-03-13_Backyard/raw"],
          ssd_photo_root_override: "E:\\Photos",
          verify_blake3: false,
        }),
        expect.any(Function),
      );
      expect(screen.getByText(/Travel RAW Staging Complete/i)).toBeInTheDocument();
    });
    expect(onSuccess).toHaveBeenCalled();
  });

  it("forwards skip_remap=true when Copy RAWs only pre-stage toggle is checked", async () => {
    render(
      <TravelMediaModal
        catalog={sampleCatalog}
        defaultSsdRoot={"E:\\Photos"}
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("2026/2026-03-13_Backyard/raw")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Select All/i }));
    fireEvent.click(screen.getByLabelText(/Copy RAWs only/i));

    const stageBtn = screen.getByRole("button", { name: /Copy 1 Folder\(s\) Only/i });
    fireEvent.click(stageBtn);

    await waitFor(() => {
      expect(api.stageCatalogMedia).toHaveBeenCalledWith(
        expect.objectContaining({
          catalog_name: "TravelTest",
          skip_remap: true,
        }),
        expect.any(Function),
      );
    });
  });
});
