import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsModal } from "../components/settings/SettingsModal";
import { api } from "../services/ipc";
import type { AppSettings } from "../types";

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(),
}));

vi.mock("../services/ipc", () => ({
  api: {
    updateSettings: vi.fn(),
    openLogsFolder: vi.fn(),
    getRecentLogs: vi.fn(),
  },
}));

const baseSettings: AppSettings = {
  scan_root: "D:\\Catalogs",
  nas_target_path: "\\\\nas\\backups",
  retention_count: 3,
  zstd_compression_level: 3,
  auto_prune_after_snapshot: true,
  dark_mode: true,
  theme_preset: "darkroom",
  theme_mode: "dark",
  machine_id: "machine-1",
  machine_name: "Studio-Desktop",
  sync_presets_include_modules: false,
  backup_machine_preferences: true,
  presets_retention_count: 5,
  nas_photo_root: "",
  travel_ssd_photo_root: "",
  media_transfer_workers: 4,
  check_for_updates_on_startup: true,
};

describe("SettingsModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.updateSettings).mockResolvedValue(undefined);
    vi.mocked(api.getRecentLogs).mockResolvedValue(["2026-12-24 INFO started"]);
  });

  it("calls onPreviewTheme live when switching mode or preset and allows cancelling", async () => {
    const onPreviewTheme = vi.fn();
    const onClose = vi.fn();

    render(
      <SettingsModal
        settings={baseSettings}
        onPreviewTheme={onPreviewTheme}
        onClose={onClose}
        onSave={vi.fn()}
      />,
    );

    const appearanceTab = screen.getByRole("tab", { name: /Appearance/i });
    fireEvent.mouseDown(appearanceTab, { button: 0, ctrlKey: false });
    fireEvent.click(appearanceTab);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /^Light$/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /^Light$/i }));
    expect(onPreviewTheme).toHaveBeenCalledWith("darkroom", "light");

    fireEvent.click(screen.getByRole("button", { name: /Charcoal/i }));
    expect(onPreviewTheme).toHaveBeenCalledWith("charcoal", "light");

    fireEvent.click(screen.getByRole("button", { name: /^Cancel$/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(api.updateSettings).not.toHaveBeenCalled();
  });

  it("persists updated theme settings when Save Settings is clicked", async () => {
    const onSave = vi.fn();

    render(<SettingsModal settings={baseSettings} onClose={vi.fn()} onSave={onSave} />);

    const appearanceTab = screen.getByRole("tab", { name: /Appearance/i });
    fireEvent.mouseDown(appearanceTab, { button: 0, ctrlKey: false });
    fireEvent.click(appearanceTab);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Antigravity/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Antigravity/i }));
    fireEvent.click(screen.getByRole("button", { name: /Save Settings/i }));

    await waitFor(() => {
      expect(api.updateSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          theme_preset: "antigravity",
          theme_mode: "dark",
          dark_mode: true,
        }),
      );
    });
    expect(onSave).toHaveBeenCalledTimes(1);
  });
});
