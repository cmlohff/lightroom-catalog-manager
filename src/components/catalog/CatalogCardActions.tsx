import {
  Archive,
  CloudDownload,
  CloudUpload,
  HardDrive,
  History,
  RotateCcw,
  Unlock,
} from "lucide-react";
import type React from "react";
import type { CatalogInfo } from "../../types";
import { Button } from "../ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";

export interface CatalogActions {
  onSnapshot: (catalog: CatalogInfo) => void;
  onRestore: (catalog: CatalogInfo) => void;
  onViewBackups: (catalog: CatalogInfo) => void;
  onCheckout: (catalog: CatalogInfo) => void;
  onCheckin: (catalog: CatalogInfo) => void;
  onPullCheckin: (catalog: CatalogInfo) => void;
  onForceRelease: (catalog: CatalogInfo) => void;
  onTravelMedia?: (catalog: CatalogInfo) => void;
}

interface CatalogCardActionsProps {
  catalog: CatalogInfo;
  disabled: boolean;
  nasReachable: boolean;
  hasPhotoRootsConfigured: boolean;
  canCheckout: boolean;
  isCheckedOutHere: boolean;
  isCheckedOutElsewhere: boolean;
  actions: CatalogActions;
}

export const CatalogCardActions: React.FC<CatalogCardActionsProps> = ({
  catalog,
  disabled,
  nasReachable,
  hasPhotoRootsConfigured,
  canCheckout,
  isCheckedOutHere,
  isCheckedOutElsewhere,
  actions,
}) => {
  const {
    onSnapshot,
    onRestore,
    onViewBackups,
    onCheckout,
    onCheckin,
    onForceRelease,
    onTravelMedia,
  } = actions;
  if (catalog.is_nas_only) {
    return (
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
    );
  }

  if (isCheckedOutHere) {
    return (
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
    );
  }

  return (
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
        {catalog.checkout_status.state === "Available" && (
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
  );
};
