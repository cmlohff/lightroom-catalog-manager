import {
  ArrowUpCircle,
  HardDrive,
  Layers,
  Moon,
  RefreshCw,
  Server,
  Settings,
  Sun,
} from "lucide-react";
import type React from "react";
import pkg from "../../package.json";
import { formatBytes, getLocalDriveLabel } from "../lib/format";
import type { EnvironmentStatus, PresetsDiffSummary } from "../types";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

interface TopBarProps {
  env: EnvironmentStatus | null;
  scanRoot?: string;
  scanning: boolean;
  presetsStatus?: PresetsDiffSummary | null;
  onOpenPresets?: () => void;
  onRefresh: () => void;
  onOpenSettings: () => void;
  darkMode: boolean;
  onToggleTheme: () => void;
  availableUpdateVersion?: string | null;
  onOpenUpdate?: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  env,
  scanRoot,
  scanning,
  presetsStatus,
  onOpenPresets,
  onRefresh,
  onOpenSettings,
  darkMode,
  onToggleTheme,
  availableUpdateVersion,
  onOpenUpdate,
}) => {
  const formatFreeSpace = (bytes?: number) => {
    if (bytes === undefined || bytes === null) return "Unknown";
    return formatBytes(bytes, 1);
  };

  const localDriveLabel = getLocalDriveLabel(scanRoot);

  const adobeStatus = (() => {
    if (!env) return null;
    if (env.lightroom_running && env.photoshop_running) {
      return {
        label: "LR & PS Active",
        variant: "warning" as const,
        tooltip:
          "Lightroom Classic and Photoshop are running. Snapshot, restore, and presets pull actions are locked.",
      };
    }
    if (env.lightroom_running) {
      return {
        label: "Lightroom Running",
        variant: "warning" as const,
        tooltip:
          "Lightroom Classic is running. Snapshot, restore, and presets pull actions are locked.",
      };
    }
    if (env.photoshop_running) {
      return {
        label: "Photoshop Running",
        variant: "warning" as const,
        tooltip:
          "Photoshop is running. Global presets pull/rollback actions are locked because Camera Raw shares preset files.",
      };
    }
    return {
      label: "Adobe Idle",
      variant: "positive" as const,
      tooltip: "Lightroom Classic and Photoshop are closed. Catalogs and presets are unlocked.",
    };
  })();

  const presetsPill = (() => {
    if (!onOpenPresets) return null;
    const status = presetsStatus?.status;
    if (status === "Synced") {
      return {
        label: "Presets: Synced",
        variant: "positive" as const,
        tooltip: "Global presets & profiles are in sync with NAS. Click to manage.",
      };
    }
    if (status === "UpdateAvailable") {
      const count =
        (presetsStatus?.new_on_nas.length ?? 0) +
        (presetsStatus?.modified_on_nas.length ?? 0) +
        (presetsStatus?.deleted_on_nas.length ?? 0);
      return {
        label: count > 0 ? `Presets: Update (${count})` : "Presets: Update",
        variant: "info" as const,
        tooltip: "Newer global presets are available on the NAS. Click to review and pull.",
      };
    }
    if (status === "LocalChanges") {
      return {
        label: "Presets: Local Changes",
        variant: "warning" as const,
        tooltip: "Local presets have changes not yet pushed to NAS. Click to review and push.",
      };
    }
    if (status === "Diverged") {
      const hasConflicts = (presetsStatus?.conflicts.length ?? 0) > 0;
      return {
        label: hasConflicts ? "Presets: Conflicts" : "Presets: Diverged",
        variant: "negative" as const,
        tooltip: "Local and NAS presets both changed. Click to review and merge safely.",
      };
    }
    if (status === "NasNotInitialized") {
      return {
        label: "Presets: Setup",
        variant: "secondary" as const,
        tooltip: "Global presets not yet initialized on NAS. Click to push initial archive.",
      };
    }
    return {
      label: status === "Offline" ? "Presets: Offline" : "Presets",
      variant: "secondary" as const,
      tooltip: "Open Global Presets & Profiles sync modal.",
    };
  })();

  return (
    <header className="sticky top-0 z-20 h-14 border-b border-border bg-card/90 px-5 backdrop-blur-md md:px-6">
      <div className="mx-auto flex h-full max-w-[2560px] items-center justify-between gap-3">
        {/* Left: Brand & Version */}
        <div className="flex min-w-0 items-center gap-2.5">
          <img src="/icon.svg" alt="" aria-hidden="true" className="size-8 shrink-0" />
          <div className="flex min-w-0 items-center gap-2">
            <h1 className="truncate text-sm font-semibold tracking-tight text-foreground md:text-[15px]">
              Lightroom Catalog Manager
            </h1>
            {availableUpdateVersion && onOpenUpdate ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={onOpenUpdate}
                    className="inline-flex shrink-0 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <Badge
                      variant="info"
                      className="h-6 cursor-pointer gap-1 px-2 text-[11px] font-medium tabular-nums transition-opacity hover:opacity-85"
                    >
                      <ArrowUpCircle className="size-3.5" strokeWidth={1.75} />
                      <span>Update v{availableUpdateVersion}</span>
                    </Badge>
                  </button>
                </TooltipTrigger>
                <TooltipContent side="bottom" sideOffset={6}>
                  Update available: v{pkg.version} → v{availableUpdateVersion}. Click to review
                  release notes and install.
                </TooltipContent>
              </Tooltip>
            ) : (
              <Badge
                variant="secondary"
                className="hidden shrink-0 font-mono text-[11px] font-medium tabular-nums sm:inline-flex"
              >
                v{pkg.version}
              </Badge>
            )}
          </div>
        </div>

        {/* Center/Right: Uniform Environment Status Strip */}
        <div className="flex shrink-0 items-center gap-1.5">
          {adobeStatus && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Badge
                  variant={adobeStatus.variant}
                  className="h-6 gap-1.5 px-2.5 text-[11px] font-medium"
                >
                  <span
                    className={`size-1.5 rounded-full bg-current ${
                      adobeStatus.variant === "warning" ? "animate-pulse" : ""
                    }`}
                  />
                  <span>{adobeStatus.label}</span>
                </Badge>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={6}>
                {adobeStatus.tooltip}
              </TooltipContent>
            </Tooltip>
          )}

          {env && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Badge
                  variant={env.nas_reachable ? "positive" : "negative"}
                  className="h-6 gap-1.5 px-2.5 text-[11px] font-medium tabular-nums"
                >
                  <span className="size-1.5 rounded-full bg-current" />
                  <Server className="size-3.5" strokeWidth={1.75} />
                  <span>NAS: {env.nas_reachable ? "Connected" : "Offline"}</span>
                  {env.nas_free_space_bytes != null && env.nas_reachable && (
                    <span className="font-mono text-[10px] opacity-85">
                      {formatFreeSpace(env.nas_free_space_bytes)}
                    </span>
                  )}
                </Badge>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={6}>
                {env.nas_resolved_path
                  ? `NAS backup target: ${env.nas_resolved_path}${
                      env.nas_free_space_bytes != null && env.nas_reachable
                        ? ` (${formatFreeSpace(env.nas_free_space_bytes)} free)`
                        : ""
                    }`
                  : "NAS backup target not configured"}
              </TooltipContent>
            </Tooltip>
          )}

          {env && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Badge
                  variant="secondary"
                  className="hidden h-6 gap-1.5 border border-border px-2.5 text-[11px] font-medium tabular-nums xl:inline-flex"
                >
                  <HardDrive className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
                  <span className="text-muted-foreground">{localDriveLabel}</span>
                  <span className="font-mono text-foreground">
                    {formatFreeSpace(env.local_free_space_bytes)} free
                  </span>
                </Badge>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={6}>
                {scanRoot?.trim()
                  ? `Available free space on local catalog drive (${scanRoot.trim()})`
                  : "Available free space on local drive"}
              </TooltipContent>
            </Tooltip>
          )}

          {presetsPill && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={onOpenPresets}
                  className="inline-flex rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Badge
                    variant={presetsPill.variant}
                    className="h-6 cursor-pointer gap-1.5 px-2.5 text-[11px] font-medium transition-opacity hover:opacity-85"
                  >
                    <Layers className="size-3.5" strokeWidth={1.75} />
                    <span>{presetsPill.label}</span>
                  </Badge>
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={6}>
                {presetsPill.tooltip}
              </TooltipContent>
            </Tooltip>
          )}
        </div>

        {/* Right: Utility Icon Actions */}
        <div className="flex shrink-0 items-center gap-1 border-l border-border pl-2.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={onRefresh}
                disabled={scanning}
                aria-label="Refresh catalogs and environment"
                className="text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <RefreshCw
                  className={`size-4 ${scanning ? "animate-spin text-foreground" : ""}`}
                  strokeWidth={1.75}
                />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={6}>
              Rescan catalogs &amp; check environment (F5)
            </TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={onToggleTheme}
                aria-label={darkMode ? "Switch to light mode" : "Switch to dark mode"}
                className="text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                {darkMode ? (
                  <Sun className="size-4" strokeWidth={1.75} />
                ) : (
                  <Moon className="size-4" strokeWidth={1.75} />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={6}>
              {darkMode ? "Switch to Light Mode" : "Switch to Dark Mode"}
            </TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={onOpenSettings}
                aria-label="Open settings"
                className="text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <Settings className="size-4" strokeWidth={1.75} />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={6}>
              Settings &amp; Appearance
            </TooltipContent>
          </Tooltip>
        </div>
      </div>
    </header>
  );
};
