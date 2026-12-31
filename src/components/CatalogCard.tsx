import {
  AlertCircle,
  Archive,
  CloudDownload,
  CloudUpload,
  Database,
  Download,
  EyeOff,
  HardDrive,
  History,
  Laptop,
  Layers,
  Lock,
  RotateCcw,
  Server,
  Sliders,
  Unlock,
} from "lucide-react";
import type React from "react";
import type { CatalogInfo } from "../types";
import { formatBytes } from "../utils/format";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Card, CardAction, CardContent, CardFooter, CardHeader, CardTitle } from "./ui/card";
import { Separator } from "./ui/separator";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

interface CatalogCardProps {
  catalog: CatalogInfo;
  disabled: boolean;
  nasReachable: boolean;
  nasTargetPath?: string;
  hasPhotoRootsConfigured?: boolean;
  onSnapshot: (catalog: CatalogInfo) => void;
  onRestore: (catalog: CatalogInfo) => void;
  onViewBackups: (catalog: CatalogInfo) => void;
  onCheckout: (catalog: CatalogInfo) => void;
  onCheckin: (catalog: CatalogInfo) => void;
  onPullCheckin: (catalog: CatalogInfo) => void;
  onForceRelease: (catalog: CatalogInfo) => void;
  onTravelMedia?: (catalog: CatalogInfo) => void;
}

export const CatalogCard: React.FC<CatalogCardProps> = ({
  catalog,
  disabled,
  nasReachable,
  nasTargetPath,
  hasPhotoRootsConfigured = false,
  onSnapshot,
  onRestore,
  onViewBackups,
  onCheckout,
  onCheckin,
  onPullCheckin,
  onForceRelease,
  onTravelMedia,
}) => {
  const formatShortDate = (iso: string) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso.split("T")[0];
    return d.toLocaleDateString();
  };

  const totalDbBytes = catalog.lrcat_size_bytes + catalog.lrcat_data_size_bytes;
  const status = catalog.checkout_status;
  const isCheckedOutHere = status.state === "CheckedOutHere";
  const isCheckedOutElsewhere = status.state === "CheckedOutElsewhere";
  const isCheckinPendingPull = status.state === "CheckinPendingPull";

  const canCheckout =
    !disabled && !catalog.is_locked && nasReachable && catalog.nas_backup_count > 0;

  const nasTooltip = nasTargetPath?.trim()
    ? `NAS backup target (${nasTargetPath.trim()})`
    : "NAS backup target";

  const borderTone = isCheckedOutHere
    ? "border-info-foreground/35"
    : isCheckedOutElsewhere
      ? "border-warning-foreground/35"
      : isCheckinPendingPull
        ? "border-positive-foreground/35"
        : "border-border";

  return (
    <Card className={`gap-0 py-0 transition-colors hover:border-foreground/25 ${borderTone}`}>
      {/* Header */}
      <CardHeader className="gap-1.5 px-4 pt-4 pb-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <div
            className={`mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-[var(--ui-radius-btn)] border border-border ${
              catalog.is_nas_only ? "bg-info text-info-foreground" : "bg-muted text-foreground"
            }`}
          >
            {catalog.is_nas_only ? (
              <Server className="size-4" strokeWidth={1.75} />
            ) : (
              <Database className="size-4" strokeWidth={1.75} />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <CardTitle className="flex items-center gap-1.5 truncate text-[15px] font-semibold tracking-tight text-foreground">
              <span className="truncate">{catalog.catalog_name}</span>
              {catalog.is_locked && (
                <Badge variant="warning" className="shrink-0 gap-1 px-1.5 py-0 text-[10px]">
                  <Lock className="size-3" strokeWidth={1.75} />
                  Locked
                </Badge>
              )}
            </CardTitle>
            <Tooltip>
              <TooltipTrigger asChild>
                <p className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                  {catalog.is_nas_only ? `Target: ${catalog.catalog_dir}` : catalog.catalog_dir}
                </p>
              </TooltipTrigger>
              <TooltipContent side="top" className="max-w-sm break-all font-mono text-[11px]">
                {catalog.catalog_dir}
              </TooltipContent>
            </Tooltip>
          </div>
        </div>

        {(catalog.is_nas_only || catalog.has_local_presets) && (
          <CardAction className="flex items-center gap-1">
            {catalog.is_nas_only && (
              <Badge variant="info" className="px-1.5 py-0.5 text-[10px]">
                NAS Only
              </Badge>
            )}
            {catalog.has_local_presets && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Badge
                    variant="secondary"
                    className="gap-1 border border-border px-1.5 py-0.5 text-[10px]"
                  >
                    <Sliders className="size-3" strokeWidth={1.75} />
                    Presets
                  </Badge>
                </TooltipTrigger>
                <TooltipContent side="top">
                  Contains custom presets in Lightroom Settings/ folder
                </TooltipContent>
              </Tooltip>
            )}
          </CardAction>
        )}
      </CardHeader>

      {/* Body */}
      <CardContent className="flex-1 space-y-2.5 px-4 pb-3">
        {/* Status Banners */}
        {isCheckedOutHere && (
          <div className="space-y-0.5 rounded-[var(--ui-radius-btn)] border border-info-foreground/20 bg-info px-2.5 py-2 text-xs text-info-foreground">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-medium">
                <Laptop className="size-3.5 shrink-0" strokeWidth={1.75} />
                Checked Out to This PC
              </span>
              <span className="font-mono text-[10px] tabular-nums opacity-85">
                {formatShortDate(status.lease.checked_out_at)}
              </span>
            </div>
            {status.lease.note && (
              <p className="truncate text-[11px] opacity-85" title={status.lease.note}>
                Note: {status.lease.note}
              </p>
            )}
          </div>
        )}

        {isCheckedOutElsewhere && (
          <div className="space-y-1 rounded-[var(--ui-radius-btn)] border border-warning-foreground/20 bg-warning px-2.5 py-2 text-xs text-warning-foreground">
            <div className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-1.5 font-medium">
                <Lock className="size-3.5 shrink-0" strokeWidth={1.75} />
                <span className="truncate">
                  {status.lease.checked_out_by_name} ({formatShortDate(status.lease.checked_out_at)}
                  )
                </span>
              </span>
              <span className="shrink-0 font-mono text-[10px] uppercase opacity-80">Leased</span>
            </div>
            {status.lease.note && (
              <p className="truncate text-[11px] opacity-85" title={status.lease.note}>
                Trip: {status.lease.note}
              </p>
            )}
          </div>
        )}

        {isCheckinPendingPull && (
          <div className="flex items-center justify-between gap-2 rounded-[var(--ui-radius-btn)] border border-positive-foreground/20 bg-positive px-2.5 py-2 text-xs text-positive-foreground">
            <span className="truncate font-medium">
              Check-In from {status.checkin.checked_in_by_name}
            </span>
            <Button
              size="xs"
              variant="secondary"
              onClick={() => onPullCheckin(catalog)}
              disabled={disabled || catalog.is_locked || !nasReachable}
              className="shrink-0 gap-1"
            >
              <Download className="size-3.5" strokeWidth={1.75} />
              Pull Latest
            </Button>
          </div>
        )}

        {!catalog.is_nas_only && nasReachable && catalog.pending_nas_push_count > 0 && (
          <button
            type="button"
            onClick={() => onViewBackups(catalog)}
            className="flex w-full items-center justify-between rounded-[var(--ui-radius-btn)] border border-info-foreground/20 bg-info px-2.5 py-1.5 text-left text-xs text-info-foreground transition-opacity hover:opacity-90"
          >
            <span className="flex items-center gap-1.5 font-medium tabular-nums">
              <CloudUpload className="size-3.5 shrink-0" strokeWidth={1.75} />
              {catalog.pending_nas_push_count === 1
                ? "1 backup pending NAS sync"
                : `${catalog.pending_nas_push_count} backups pending NAS sync`}
            </span>
            <span className="text-[11px] font-semibold underline">Push</span>
          </button>
        )}

        {catalog.quarantined_files_exist && (
          <div className="flex items-center justify-between rounded-[var(--ui-radius-btn)] border border-warning-foreground/20 bg-warning px-2.5 py-1.5 text-xs text-warning-foreground">
            <span className="flex items-center gap-1.5 font-medium">
              <AlertCircle className="size-3.5 shrink-0" strokeWidth={1.75} />
              Quarantined files exist
            </span>
            <button
              type="button"
              onClick={() => onViewBackups(catalog)}
              className="text-[11px] font-semibold underline hover:opacity-80"
            >
              Manage
            </button>
          </div>
        )}

        {/* Recessed Metric Grid */}
        <div className="grid grid-cols-2 gap-2 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-2.5 text-xs">
          {!catalog.is_nas_only ? (
            <>
              <Tooltip>
                <TooltipTrigger asChild>
                  <div className="min-w-0 cursor-help">
                    <span className="block text-[11px] text-muted-foreground">Core DB</span>
                    <span className="font-mono text-[13px] font-semibold tabular-nums text-foreground">
                      {formatBytes(totalDbBytes)}
                    </span>
                  </div>
                </TooltipTrigger>
                <TooltipContent side="top">
                  .lrcat SQLite database + .lrcat-data AI mask store (backed up &amp; verified)
                </TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <div className="min-w-0 cursor-help">
                    <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                      <EyeOff className="size-3" strokeWidth={1.75} />
                      Previews
                    </span>
                    <span className="flex items-center gap-1 font-mono text-[13px] font-medium tabular-nums text-foreground">
                      {formatBytes(catalog.preview_size_bytes)}
                    </span>
                  </div>
                </TooltipTrigger>
                <TooltipContent side="top">
                  Disposable .lrdata preview caches — excluded from backups to save space
                </TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <div className="min-w-0 border-t border-border/60 pt-2">
                    <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                      <HardDrive className="size-3" strokeWidth={1.75} />
                      Local Backups
                    </span>
                    <span className="font-mono text-[13px] font-semibold tabular-nums text-foreground">
                      {catalog.local_backup_count}
                    </span>
                  </div>
                </TooltipTrigger>
                <TooltipContent side="top">
                  Local backups stored in Backups/ subfolder
                </TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <div className="min-w-0 border-t border-border/60 pt-2">
                    <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                      <Server className="size-3" strokeWidth={1.75} />
                      NAS Backups
                    </span>
                    <span className="font-mono text-[13px] font-semibold tabular-nums text-foreground">
                      {catalog.nas_backup_count}
                    </span>
                  </div>
                </TooltipTrigger>
                <TooltipContent side="top">{nasTooltip}</TooltipContent>
              </Tooltip>
            </>
          ) : (
            <>
              <div className="col-span-2 flex items-center justify-between gap-2 pb-1.5">
                <span className="text-[11px] text-muted-foreground">
                  Available on NAS for checkout
                </span>
                {catalog.nas_smart_previews_available && (
                  <Badge variant="info" className="gap-1 font-mono text-[10px] tabular-nums">
                    <Layers className="size-3" strokeWidth={1.75} />
                    SP {formatBytes(catalog.nas_smart_previews_size_bytes)}
                  </Badge>
                )}
              </div>
              <div className="border-t border-border/60 pt-2">
                <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                  <Server className="size-3" strokeWidth={1.75} />
                  NAS Backups
                </span>
                <span className="font-mono text-[13px] font-semibold tabular-nums text-foreground">
                  {catalog.nas_backup_count}
                </span>
              </div>
              <div className="border-t border-border/60 pt-2">
                <span className="block text-[11px] text-muted-foreground">Latest Archive</span>
                <span className="font-mono text-[12px] tabular-nums text-foreground">
                  {catalog.last_modified.split(" ")[0]}
                </span>
              </div>
            </>
          )}
        </div>

        {/* Smart Previews & Last Modified Meta */}
        {!catalog.is_nas_only && (
          <div className="flex items-center justify-between gap-2 px-0.5 text-[11px] text-muted-foreground">
            {catalog.smart_previews_size_bytes > 0 || catalog.nas_smart_previews_available ? (
              <span className="flex min-w-0 items-center gap-1 truncate tabular-nums">
                <Layers className="size-3 shrink-0" strokeWidth={1.75} />
                <span className="truncate font-mono">
                  SP{" "}
                  {catalog.smart_previews_size_bytes > 0
                    ? formatBytes(catalog.smart_previews_size_bytes)
                    : "NAS only"}
                </span>
              </span>
            ) : (
              <span>No Smart Previews</span>
            )}
            <span className="shrink-0 font-mono tabular-nums">
              {catalog.last_modified.split(" ")[0]}
            </span>
          </div>
        )}
      </CardContent>

      <Separator />

      {/* Footer Actions */}
      <CardFooter className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        {catalog.is_nas_only ? (
          <>
            <Button
              variant="outline"
              size="sm"
              className="h-8 text-xs"
              onClick={() => onViewBackups(catalog)}
            >
              <History className="size-4" strokeWidth={1.75} />
              Backups
            </Button>

            <Button
              size="sm"
              className="h-8 text-xs"
              onClick={() => onCheckout(catalog)}
              disabled={!canCheckout || isCheckedOutElsewhere}
              title={
                isCheckedOutElsewhere
                  ? "Catalog is checked out to another machine"
                  : !nasReachable
                    ? "Connect to NAS to check out"
                    : "Check out this catalog to this PC"
              }
            >
              <CloudDownload className="size-4" strokeWidth={1.75} />
              Check Out to This PC
            </Button>
          </>
        ) : isCheckedOutHere ? (
          <>
            <div className="flex items-center gap-1.5">
              <Button
                variant="outline"
                size="sm"
                className="h-8 px-2.5 text-xs"
                onClick={() => onViewBackups(catalog)}
              >
                <History className="size-4" strokeWidth={1.75} />
                Backups
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="h-8 px-2.5 text-xs text-muted-foreground hover:text-foreground"
                onClick={() => onSnapshot(catalog)}
                disabled={disabled || catalog.is_locked}
                title="Create a local travel snapshot while checked out"
              >
                <Archive className="size-4" strokeWidth={1.75} />
                Travel
              </Button>
              {hasPhotoRootsConfigured && onTravelMedia && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="text-muted-foreground hover:text-foreground"
                      onClick={() => onTravelMedia(catalog)}
                      disabled={disabled || catalog.is_locked}
                      aria-label="Travel RAWs"
                    >
                      <HardDrive className="size-4" strokeWidth={1.75} />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="top">
                    {catalog.is_locked
                      ? "Close Lightroom before syncing or remapping RAWs"
                      : "Travel RAWs: Stage to SSD or Sync & Remap to NAS"}
                  </TooltipContent>
                </Tooltip>
              )}
            </div>

            <Button
              size="sm"
              className="h-8 text-xs"
              onClick={() => onCheckin(catalog)}
              disabled={disabled || catalog.is_locked || !nasReachable}
              title={
                !nasReachable
                  ? "Connect to NAS to check in your changes"
                  : catalog.is_locked
                    ? "Close Lightroom before checking in"
                    : "Upload changes to NAS and release checkout lease"
              }
            >
              <CloudUpload className="size-4" strokeWidth={1.75} />
              Check In
            </Button>
          </>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-1">
              <Button
                variant="outline"
                size="sm"
                className="h-8 px-2.5 text-xs"
                onClick={() => onViewBackups(catalog)}
              >
                <History className="size-4" strokeWidth={1.75} />
                Backups
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="h-8 px-2.5 text-xs"
                onClick={() => onRestore(catalog)}
                disabled={disabled || catalog.is_locked || isCheckedOutElsewhere}
                title={
                  isCheckedOutElsewhere
                    ? "Disabled while checked out on another machine"
                    : catalog.is_locked
                      ? "Close Lightroom before restoring"
                      : "Restore from backup"
                }
              >
                <RotateCcw className="size-4" strokeWidth={1.75} />
                Restore
              </Button>
              {hasPhotoRootsConfigured && !catalog.is_nas_only && onTravelMedia && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="text-muted-foreground hover:text-foreground"
                      onClick={() => onTravelMedia(catalog)}
                      disabled={disabled || catalog.is_locked}
                      aria-label="Travel RAWs"
                    >
                      <HardDrive className="size-4" strokeWidth={1.75} />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="top">
                    {catalog.is_locked
                      ? "Close Lightroom before syncing or remapping RAWs"
                      : "Travel RAWs: Stage to SSD or Sync & Remap to NAS"}
                  </TooltipContent>
                </Tooltip>
              )}
              {status.state === "Available" && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="text-muted-foreground hover:text-foreground"
                      onClick={() => onCheckout(catalog)}
                      disabled={!canCheckout}
                      aria-label="Check Out"
                    >
                      <CloudDownload className="size-4" strokeWidth={1.75} />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="top">
                    {!nasReachable
                      ? "Connect to NAS to check out"
                      : catalog.nas_backup_count === 0
                        ? "Create a NAS snapshot first before checking out"
                        : "Acquire NAS checkout lease for this PC"}
                  </TooltipContent>
                </Tooltip>
              )}
              {isCheckedOutElsewhere && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-8 px-2 text-xs text-muted-foreground hover:text-destructive"
                  onClick={() => onForceRelease(catalog)}
                  title="Emergency lease recovery"
                >
                  <Unlock className="size-3.5" strokeWidth={1.75} />
                  Force Release
                </Button>
              )}
            </div>

            <Button
              size="sm"
              className="h-8 text-xs"
              onClick={() => onSnapshot(catalog)}
              disabled={disabled || catalog.is_locked || isCheckedOutElsewhere}
              title={
                isCheckedOutElsewhere
                  ? "Disabled while checked out on another machine"
                  : catalog.is_locked
                    ? "Close Lightroom before creating a snapshot"
                    : "Create verified backup snapshot"
              }
            >
              <Archive className="size-4" strokeWidth={1.75} />
              Snapshot Now
            </Button>
          </>
        )}
      </CardFooter>
    </Card>
  );
};
