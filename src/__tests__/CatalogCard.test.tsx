import { fireEvent, render, screen } from "@testing-library/react";
import type React from "react";
import { describe, expect, it, vi } from "vitest";
import { CatalogCard } from "../components/catalog/CatalogCard";
import { TooltipProvider } from "../components/ui/tooltip";
import type { CatalogInfo } from "../types";

function makeCatalog(overrides: Partial<CatalogInfo> = {}): CatalogInfo {
  return {
    catalog_name: "Studio-2026",
    catalog_dir: "C:\\Lightroom Catalogs\\Studio-2026",
    lrcat_file_path: "C:\\Lightroom Catalogs\\Studio-2026\\Studio-2026.lrcat",
    lrcat_size_bytes: 50_000_000,
    lrcat_data_size_bytes: 10_000_000,
    preview_size_bytes: 500_000_000,
    smart_previews_size_bytes: 20_000_000,
    nas_smart_previews_available: true,
    nas_smart_previews_size_bytes: 15_000_000,
    has_local_presets: true,
    is_locked: false,
    local_backup_count: 2,
    nas_backup_count: 2,
    pending_nas_push_count: 0,
    quarantined_files_exist: false,
    last_modified: "2026-12-30T10:00:00Z",
    checkout_status: { state: "Available" },
    is_nas_only: false,
    ...overrides,
  };
}

function renderCard(
  catalog: CatalogInfo,
  props: Partial<React.ComponentProps<typeof CatalogCard>> = {},
) {
  const callbacks = {
    onSnapshot: vi.fn(),
    onRestore: vi.fn(),
    onViewBackups: vi.fn(),
    onCheckout: vi.fn(),
    onCheckin: vi.fn(),
    onPullCheckin: vi.fn(),
    onForceRelease: vi.fn(),
    onTravelMedia: vi.fn(),
  };

  render(
    <TooltipProvider>
      <CatalogCard
        catalog={catalog}
        disabled={false}
        nasReachable={true}
        nasTargetPath="\\\\nas\\photos\\backups"
        hasPhotoRootsConfigured={true}
        actions={callbacks}
        {...props}
      />
    </TooltipProvider>,
  );

  return callbacks;
}

describe("CatalogCard", () => {
  it("renders standard actions for an available catalog and fires callbacks", () => {
    const catalog = makeCatalog();
    const callbacks = renderCard(catalog);

    expect(screen.getByText("Studio-2026")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Snapshot Now/i }));
    expect(callbacks.onSnapshot).toHaveBeenCalledWith(catalog);

    fireEvent.click(screen.getByRole("button", { name: /Check Out/i }));
    expect(callbacks.onCheckout).toHaveBeenCalledWith(catalog);

    fireEvent.click(screen.getByRole("button", { name: /Travel RAWs/i }));
    expect(callbacks.onTravelMedia).toHaveBeenCalledWith(catalog);
  });

  it("shows Check In action when checked out on this machine", () => {
    const catalog = makeCatalog({
      checkout_status: {
        state: "CheckedOutHere",
        lease: {
          schema_version: 1,
          lease_id: "lease-1",
          catalog_name: "Studio-2026",
          checked_out_by_id: "laptop-1",
          checked_out_by_name: "TRAVEL-LAPTOP",
          checked_out_at: "2026-12-30T12:00:00Z",
          base_backup_filename: "Studio-2026_backup.tar.zst",
          base_backup_blake3: "abc123",
          smart_previews_filename: null,
          smart_previews_blake3: null,
          note: "Road trip",
        },
      },
    });
    const callbacks = renderCard(catalog);

    expect(screen.getByText(/Checked Out to This PC/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Check In/i }));
    expect(callbacks.onCheckin).toHaveBeenCalledWith(catalog);
  });

  it("shows Force Release action when checked out elsewhere", () => {
    const catalog = makeCatalog({
      checkout_status: {
        state: "CheckedOutElsewhere",
        lease: {
          schema_version: 1,
          lease_id: "lease-2",
          catalog_name: "Studio-2026",
          checked_out_by_id: "desktop-2",
          checked_out_by_name: "DESKTOP-MAIN",
          checked_out_at: "2026-12-30T12:00:00Z",
          base_backup_filename: "Studio-2026_backup.tar.zst",
          base_backup_blake3: "abc123",
          smart_previews_filename: null,
          smart_previews_blake3: null,
          note: null,
        },
      },
    });
    const callbacks = renderCard(catalog);

    expect(screen.getByText(/DESKTOP-MAIN/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Snapshot Now/i })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /Force Release/i }));
    expect(callbacks.onForceRelease).toHaveBeenCalledWith(catalog);
  });

  it("shows Pull Check-In action when a remote check-in is pending pull", () => {
    const catalog = makeCatalog({
      checkout_status: {
        state: "CheckinPendingPull",
        checkin: {
          schema_version: 1,
          checked_in_by_id: "laptop-1",
          checked_in_by_name: "TRAVEL-LAPTOP",
          checked_in_at: "2026-12-30T15:00:00Z",
          checkin_backup_filename: "Studio-2026_backup_2026-12-30_150000.tar.zst",
          checkin_backup_blake3: "def456",
        },
      },
    });
    const callbacks = renderCard(catalog);

    expect(screen.getByText(/Check-In from TRAVEL-LAPTOP/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Pull Latest/i }));
    expect(callbacks.onPullCheckin).toHaveBeenCalledWith(catalog);
  });
});
