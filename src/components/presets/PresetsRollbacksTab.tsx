import { CheckCircle2, Loader2, RotateCcw, ShieldCheck } from "lucide-react";
import type React from "react";
import type { BackupEntry } from "../../types";
import { formatBytes } from "../../utils/format";
import { Alert, AlertDescription } from "../ui/alert";
import { Button } from "../ui/button";

interface PresetsRollbacksTabProps {
  rollbacks: BackupEntry[];
  loadingRollbacks: boolean;
  confirmRestorePath: string | null;
  restoreMessage: string | null;
  running: boolean;
  editingAppRunning: boolean;
  onConfirmPathChange: (path: string | null) => void;
  onRestoreRollback: (entry: BackupEntry) => void;
}

export const PresetsRollbacksTab: React.FC<PresetsRollbacksTabProps> = ({
  rollbacks,
  loadingRollbacks,
  confirmRestorePath,
  restoreMessage,
  running,
  editingAppRunning,
  onConfirmPathChange,
  onRestoreRollback,
}) => (
  <div className="space-y-3">
    {restoreMessage && (
      <Alert variant="positive">
        <CheckCircle2 className="size-4" strokeWidth={1.75} />
        <AlertDescription className="text-xs">{restoreMessage}</AlertDescription>
      </Alert>
    )}

    <p className="text-[11px] text-muted-foreground">
      Automatic pre-pull snapshots stored in{" "}
      <code className="font-mono text-foreground">
        %APPDATA%\LightroomCatalogManager\presets_backups
      </code>
      . Restoring reverts allowlisted preset folders (leaving{" "}
      <code className="font-mono text-foreground">Lightroom\Preferences</code> untouched).
    </p>

    {loadingRollbacks ? (
      <div className="flex items-center justify-center gap-2 py-8 text-muted-foreground">
        <Loader2 className="size-4 animate-spin" strokeWidth={1.75} />
        <span>Loading local rollback snapshots...</span>
      </div>
    ) : rollbacks.length === 0 ? (
      <div className="rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-6 text-center text-muted-foreground">
        No local presets rollback snapshots found yet. One is created automatically before every
        pull from NAS.
      </div>
    ) : (
      <div className="space-y-2">
        {rollbacks.map((entry) => {
          const isConfirming = confirmRestorePath === entry.path;
          return (
            <div
              key={entry.path}
              className="space-y-2 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3.5"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0 space-y-0.5">
                  <div className="truncate font-mono font-medium text-foreground">
                    {entry.filename}
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5 text-[11px] text-muted-foreground tabular-nums">
                    <span className="font-mono">{entry.created_at}</span>
                    <span className="font-mono">{formatBytes(entry.size_bytes)}</span>
                    {entry.blake3_available ? (
                      <span className="inline-flex items-center gap-1 text-positive-foreground">
                        <ShieldCheck className="size-3.5" strokeWidth={1.75} />
                        BLAKE3 verified
                      </span>
                    ) : (
                      <span className="text-warning-foreground">No checksum</span>
                    )}
                  </div>
                </div>

                {!isConfirming && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 shrink-0 text-xs"
                    disabled={running || editingAppRunning || !entry.blake3_available}
                    onClick={() => onConfirmPathChange(entry.path)}
                  >
                    <RotateCcw className="size-4" strokeWidth={1.75} />
                    Restore
                  </Button>
                )}
              </div>

              {isConfirming && (
                <div className="flex items-center justify-between gap-2 border-t border-border/70 pt-2">
                  <span className="text-[11px] text-warning-foreground">
                    Revert local presets to this snapshot?
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      disabled={running}
                      onClick={() => onConfirmPathChange(null)}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      disabled={running || editingAppRunning}
                      onClick={() => onRestoreRollback(entry)}
                    >
                      Confirm Restore
                    </Button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    )}
  </div>
);
