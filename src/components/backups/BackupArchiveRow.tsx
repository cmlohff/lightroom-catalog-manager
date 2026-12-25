import {
  Ban,
  Check,
  CloudUpload,
  Copy,
  HardDrive,
  Loader2,
  RotateCcw,
  Server,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import type React from "react";
import type { BackupFileMeta, ProgressEvent } from "../../types";
import { formatBytes } from "../../utils/format";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Progress } from "../ui/progress";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";

interface BackupArchiveRowProps {
  backup: BackupFileMeta;
  relativeTime: string;
  isCopied: boolean;
  isPushingThis: boolean;
  isBusy: boolean;
  deleting: boolean;
  nasReachable: boolean;
  pushCancelling: boolean;
  pushProgress: ProgressEvent | null;
  onPushToNas: (backup: BackupFileMeta) => void;
  onCancelPush: () => void;
  onCopyPath: (path: string) => void;
  onRestore: (path: string) => void;
  onDelete: (backup: BackupFileMeta) => void;
}

export const BackupArchiveRow: React.FC<BackupArchiveRowProps> = ({
  backup,
  relativeTime,
  isCopied,
  isPushingThis,
  isBusy,
  deleting,
  nasReachable,
  pushCancelling,
  pushProgress,
  onPushToNas,
  onCancelPush,
  onCopyPath,
  onRestore,
  onDelete,
}) => {
  const showPushButton = !backup.is_nas && !backup.on_nas;
  const pct =
    pushProgress && pushProgress.total_bytes > 0
      ? Math.min(100, Math.round((pushProgress.bytes_processed / pushProgress.total_bytes) * 100))
      : null;

  return (
    <div className="space-y-2.5 rounded-[var(--ui-radius-btn)] border border-border/80 bg-muted/60 p-3 text-xs transition-colors hover:border-foreground/20">
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex min-w-0 items-start gap-2.5">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-[var(--ui-radius-btn)] border border-border bg-card text-foreground">
            {backup.is_nas ? (
              <Server className="size-4" strokeWidth={1.75} />
            ) : (
              <HardDrive className="size-4" strokeWidth={1.75} />
            )}
          </div>
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className="truncate font-mono text-[12px] font-medium text-foreground"
                title={backup.filename}
              >
                {backup.filename}
              </span>
              <Badge
                variant={backup.is_nas ? "info" : "secondary"}
                className="px-1.5 py-0 text-[10px]"
              >
                {backup.is_nas ? "NAS" : "Local"}
              </Badge>
              {showPushButton && (
                <Badge variant="warning" className="px-1.5 py-0 text-[10px]">
                  Local only
                </Badge>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-muted-foreground tabular-nums">
              <span title={backup.created_at} className="font-mono text-foreground/80">
                {relativeTime}
              </span>
              <span className="font-mono text-foreground/90">{formatBytes(backup.size_bytes)}</span>
              {backup.blake3_available ? (
                <span className="inline-flex items-center gap-1 text-positive-foreground">
                  <ShieldCheck className="size-3.5" strokeWidth={1.75} />
                  BLAKE3 verified
                </span>
              ) : (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="inline-flex cursor-help items-center gap-1 text-muted-foreground">
                      No checksum
                    </span>
                  </TooltipTrigger>
                  <TooltipContent side="top">
                    No .blake3 sidecar file found for this archive
                  </TooltipContent>
                </Tooltip>
              )}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {showPushButton && !isPushingThis && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="outline"
                  size="xs"
                  className="h-7 gap-1 px-2 text-[11px]"
                  onClick={() => onPushToNas(backup)}
                  disabled={!nasReachable || isBusy || deleting}
                >
                  <CloudUpload className="size-3.5" strokeWidth={1.75} />
                  Push to NAS
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top">
                {!nasReachable
                  ? "Connect to NAS to push this local backup"
                  : "Replicate this local backup to NAS with BLAKE3 verification"}
              </TooltipContent>
            </Tooltip>
          )}

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                className="size-7 text-muted-foreground hover:text-foreground"
                aria-label="Copy full archive path"
                onClick={() => onCopyPath(backup.path)}
              >
                {isCopied ? (
                  <Check className="size-3.5 text-positive-foreground" strokeWidth={1.75} />
                ) : (
                  <Copy className="size-3.5" strokeWidth={1.75} />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">Copy full archive path</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                className="size-7 text-info-foreground hover:bg-info"
                aria-label="Restore this backup"
                disabled={isBusy}
                onClick={() => onRestore(backup.path)}
              >
                <RotateCcw className="size-3.5" strokeWidth={1.75} />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">Restore this backup</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                className="size-7 text-muted-foreground hover:bg-alert hover:text-alert-foreground"
                aria-label="Delete this archive"
                disabled={deleting || isBusy}
                onClick={() => onDelete(backup)}
              >
                <Trash2 className="size-3.5" strokeWidth={1.75} />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">Delete this archive</TooltipContent>
          </Tooltip>
        </div>
      </div>

      {isPushingThis && (
        <div className="space-y-1.5 border-t border-border/60 pt-2">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="flex min-w-0 items-center gap-1.5 text-foreground">
              <Loader2 className="size-3.5 shrink-0 animate-spin" strokeWidth={1.75} />
              <span className="truncate">
                {pushCancelling
                  ? "Cancelling..."
                  : pushProgress?.message || "Preparing NAS replication..."}
              </span>
            </span>
            <div className="flex shrink-0 items-center gap-2">
              {pct !== null && (
                <span className="font-mono text-muted-foreground tabular-nums">
                  {pct}%
                  {pushProgress && pushProgress.rate_mb_s > 0.05
                    ? ` • ${pushProgress.rate_mb_s.toFixed(1)} MB/s`
                    : ""}
                </span>
              )}
              <Button variant="outline" size="xs" onClick={onCancelPush} disabled={pushCancelling}>
                <Ban className="size-3" strokeWidth={1.75} />
                Cancel
              </Button>
            </div>
          </div>
          {pct !== null ? (
            <Progress value={Math.max(2, pct)} className="h-1.5" />
          ) : (
            <Progress value={100} className="h-1.5 animate-pulse" />
          )}
        </div>
      )}
    </div>
  );
};
