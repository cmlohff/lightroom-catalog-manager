import { AlertCircle, Ban, CheckCircle2, Loader2, Trash2 } from "lucide-react";
import type React from "react";
import type { BackupFileMeta, ProgressEvent, RetentionReport } from "../types";
import { formatBytes } from "../utils/format";
import { BackupArchiveRow } from "./backups/BackupArchiveRow";
import { Alert, AlertDescription } from "./ui/alert";
import { Button } from "./ui/button";

function formatRelativeTime(dateStr: string): string {
  try {
    const normalized = dateStr.replace(" ", "T");
    const d = new Date(normalized);
    if (Number.isNaN(d.getTime())) return dateStr.split(" ")[0];
    const diffMs = Date.now() - d.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    if (diffMins < 1) return "Just now";
    if (diffMins < 60) return `${diffMins}m ago`;
    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24) return `${diffHours}h ago`;
    const diffDays = Math.floor(diffHours / 24);
    if (diffDays < 30) return `${diffDays}d ago`;
    return dateStr.split(" ")[0];
  } catch {
    return dateStr;
  }
}

interface BackupsListTabProps {
  backups: BackupFileMeta[];
  retentionReport: RetentionReport | null;
  retentionLimit: number;
  quarantinedCount: number;
  pushNotice: { kind: "success" | "cancelled"; text: string } | null;
  loading: boolean;
  deleting: boolean;
  isBusy: boolean;
  copiedPath: string | null;
  pushingPath: string | null;
  nasReachable: boolean;
  pushCancelling: boolean;
  pushProgress: ProgressEvent | null;
  onPruneExpired: () => void;
  onOpenQuarantineTab: () => void;
  onPushToNas: (backup: BackupFileMeta) => void;
  onCancelPush: () => void;
  onCopyPath: (path: string) => void;
  onRestore: (path: string) => void;
  onDelete: (backup: BackupFileMeta) => void;
}

export const BackupsListTab: React.FC<BackupsListTabProps> = ({
  backups,
  retentionReport,
  retentionLimit,
  quarantinedCount,
  pushNotice,
  loading,
  deleting,
  isBusy,
  copiedPath,
  pushingPath,
  nasReachable,
  pushCancelling,
  pushProgress,
  onPruneExpired,
  onOpenQuarantineTab,
  onPushToNas,
  onCancelPush,
  onCopyPath,
  onRestore,
  onDelete,
}) => {
  return (
    <div className="space-y-4">
      {retentionReport && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3.5">
          <div className="space-y-0.5">
            <h3 className="text-xs font-semibold text-foreground">Retention Policy Status</h3>
            <p className="text-xs text-muted-foreground tabular-nums">
              Keep latest{" "}
              <strong className="font-mono font-semibold text-foreground">{retentionLimit}</strong>{" "}
              local backups
            </p>
          </div>
          {retentionReport.expired_candidates.length > 0 && (
            <Button
              variant="destructive"
              size="sm"
              className="h-8 text-xs tabular-nums"
              onClick={onPruneExpired}
              disabled={deleting || isBusy}
            >
              <Trash2 className="size-4" strokeWidth={1.75} />
              Prune {retentionReport.expired_candidates.length} Expired (
              {formatBytes(retentionReport.bytes_reclaimable)})
            </Button>
          )}
        </div>
      )}

      {quarantinedCount > 0 && (
        <Alert variant="warning" className="flex items-center justify-between gap-3 py-2.5">
          <div className="flex items-center gap-2">
            <AlertCircle className="size-4 shrink-0" strokeWidth={1.75} />
            <span className="text-xs font-medium tabular-nums">
              {quarantinedCount} quarantined item
              {quarantinedCount === 1 ? "" : "s"} found
            </span>
          </div>
          <Button variant="outline" size="xs" onClick={onOpenQuarantineTab}>
            Review
          </Button>
        </Alert>
      )}

      {pushNotice && (
        <Alert variant={pushNotice.kind === "success" ? "positive" : "muted"}>
          {pushNotice.kind === "success" ? (
            <CheckCircle2 className="size-4" strokeWidth={1.75} />
          ) : (
            <Ban className="size-4" strokeWidth={1.75} />
          )}
          <AlertDescription className="text-xs">{pushNotice.text}</AlertDescription>
        </Alert>
      )}

      <div className="space-y-2.5">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground tabular-nums">
          Discovered Archives ({backups.length})
        </h3>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
            <Loader2 className="size-4 animate-spin" strokeWidth={1.75} />
            Scanning backups...
          </div>
        ) : backups.length > 0 ? (
          <div className="space-y-2">
            {backups.map((b) => (
              <BackupArchiveRow
                key={b.path}
                backup={b}
                relativeTime={formatRelativeTime(b.created_at)}
                isCopied={copiedPath === b.path}
                isPushingThis={pushingPath === b.path}
                isBusy={isBusy}
                deleting={deleting}
                nasReachable={nasReachable}
                pushCancelling={pushCancelling}
                pushProgress={pushProgress}
                onPushToNas={onPushToNas}
                onCancelPush={onCancelPush}
                onCopyPath={onCopyPath}
                onRestore={onRestore}
                onDelete={onDelete}
              />
            ))}
          </div>
        ) : (
          <div className="rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-8 text-center text-xs text-muted-foreground">
            No backup archives found locally or on NAS.
          </div>
        )}
      </div>
    </div>
  );
};
