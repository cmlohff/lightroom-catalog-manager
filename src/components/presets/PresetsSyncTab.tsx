import { CheckCircle2, ChevronDown, ChevronRight, Loader2 } from "lucide-react";
import type React from "react";
import type {
  PresetsDiffSummary,
  PresetsPullReport,
  PresetsPushReport,
  ProgressEvent,
} from "../../types";
import { formatBytes } from "../../utils/format";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { Badge } from "../ui/badge";
import { Checkbox } from "../ui/checkbox";
import { Label } from "../ui/label";
import { Progress } from "../ui/progress";
import { PresetsConflictList } from "./PresetsConflictList";

function formatRelativeOrLocal(iso?: string | null): string {
  if (!iso) return "Never";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  const diffMs = Date.now() - parsed.getTime();
  const diffMins = Math.floor(diffMs / 60_000);
  let rel = "";
  if (diffMs >= 0) {
    if (diffMins < 1) rel = "just now";
    else if (diffMins < 60) rel = `${diffMins}m ago`;
    else if (diffMins < 1440) rel = `${Math.floor(diffMins / 60)}h ago`;
    else rel = `${Math.floor(diffMins / 1440)}d ago`;
  }
  return rel ? `${parsed.toLocaleString()} (${rel})` : parsed.toLocaleString();
}

interface PresetsSyncTabProps {
  status: PresetsDiffSummary | null;
  showDiffDetails: boolean;
  mirrorDeletions: boolean;
  running: boolean;
  cancelling: boolean;
  progress: ProgressEvent | null;
  progressPct: number | null;
  pushReport: PresetsPushReport | null;
  pullReport: PresetsPullReport | null;
  onToggleDiffDetails: () => void;
  onMirrorDeletionsChange: (mirror: boolean) => void;
}

export const PresetsSyncTab: React.FC<PresetsSyncTabProps> = ({
  status,
  showDiffDetails,
  mirrorDeletions,
  running,
  cancelling,
  progress,
  progressPct,
  pushReport,
  pullReport,
  onToggleDiffDetails,
  onMirrorDeletionsChange,
}) => {
  const newNasCount = status?.new_on_nas.length ?? 0;
  const modNasCount = status?.modified_on_nas.length ?? 0;
  const delNasCount = status?.deleted_on_nas.length ?? 0;
  const newLocalCount = status?.new_locally.length ?? 0;
  const modLocalCount = status?.modified_locally.length ?? 0;
  const delLocalCount = status?.deleted_locally.length ?? 0;
  const conflictCount = status?.conflicts.length ?? 0;

  const totalDiffCount =
    newNasCount +
    modNasCount +
    delNasCount +
    newLocalCount +
    modLocalCount +
    delLocalCount +
    conflictCount;

  return (
    <div className="space-y-4">
      <div className="space-y-1.5 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground">Last NAS Update By</span>
          <span className="font-semibold text-foreground">
            {status?.nas_updated_by || "Not initialized yet"}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground">Last NAS Timestamp</span>
          <span className="font-mono text-foreground/90 tabular-nums">
            {formatRelativeOrLocal(status?.nas_updated_at)}
          </span>
        </div>
      </div>

      {status && (
        <div className="overflow-hidden rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted">
          <button
            type="button"
            onClick={onToggleDiffDetails}
            className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-colors hover:bg-card/60"
          >
            <div className="flex flex-wrap items-center gap-2">
              {showDiffDetails ? (
                <ChevronDown className="size-4 text-muted-foreground" strokeWidth={1.75} />
              ) : (
                <ChevronRight className="size-4 text-muted-foreground" strokeWidth={1.75} />
              )}
              <span className="font-semibold text-foreground">Changes Summary</span>
              {totalDiffCount === 0 ? (
                <Badge variant="positive" className="font-mono text-[10px]">
                  No differences
                </Badge>
              ) : (
                <div className="flex flex-wrap items-center gap-1 font-mono text-[10px] tabular-nums">
                  {newNasCount > 0 && (
                    <Badge variant="info" className="px-1.5 py-0 text-[10px]">
                      +{newNasCount} NAS
                    </Badge>
                  )}
                  {modNasCount > 0 && (
                    <Badge variant="info" className="px-1.5 py-0 text-[10px]">
                      ~{modNasCount} NAS
                    </Badge>
                  )}
                  {delNasCount > 0 && (
                    <Badge variant="warning" className="px-1.5 py-0 text-[10px]">
                      -{delNasCount} NAS
                    </Badge>
                  )}
                  {newLocalCount > 0 && (
                    <Badge variant="warning" className="px-1.5 py-0 text-[10px]">
                      +{newLocalCount} local
                    </Badge>
                  )}
                  {modLocalCount > 0 && (
                    <Badge variant="warning" className="px-1.5 py-0 text-[10px]">
                      ~{modLocalCount} local
                    </Badge>
                  )}
                  {delLocalCount > 0 && (
                    <Badge
                      variant="secondary"
                      className="border border-border px-1.5 py-0 text-[10px]"
                    >
                      -{delLocalCount} local
                    </Badge>
                  )}
                  {conflictCount > 0 && (
                    <Badge variant="negative" className="px-1.5 py-0 text-[10px]">
                      {conflictCount} {conflictCount === 1 ? "conflict" : "conflicts"}
                    </Badge>
                  )}
                </div>
              )}
            </div>
            <span className="shrink-0 text-[11px] text-muted-foreground">
              {showDiffDetails ? "Hide" : "Details"}
            </span>
          </button>

          {showDiffDetails && totalDiffCount > 0 && (
            <div className="ui-scroll max-h-48 space-y-2.5 overflow-y-auto border-t border-border/70 px-3.5 py-3">
              {[
                { title: "New on NAS", items: status.new_on_nas, tone: "text-info-foreground" },
                {
                  title: "Modified on NAS",
                  items: status.modified_on_nas,
                  tone: "text-info-foreground",
                },
                {
                  title: "Deleted on NAS",
                  items: status.deleted_on_nas,
                  tone: "text-warning-foreground",
                },
                {
                  title: "New Locally",
                  items: status.new_locally,
                  tone: "text-warning-foreground",
                },
                {
                  title: "Modified Locally",
                  items: status.modified_locally,
                  tone: "text-warning-foreground",
                },
                {
                  title: "Deleted Locally",
                  items: status.deleted_locally,
                  tone: "text-muted-foreground",
                },
                {
                  title: "Conflicts (Modified on Both Sides)",
                  items: status.conflicts,
                  tone: "text-alert-foreground",
                },
              ]
                .filter((g) => g.items.length > 0)
                .map((group) => (
                  <div key={group.title} className="space-y-1">
                    <div className={`text-[11px] font-semibold ${group.tone}`}>
                      {group.title} ({group.items.length})
                    </div>
                    <ul className="space-y-0.5 font-mono text-[11px] text-foreground/85">
                      {group.items.map((f) => (
                        <li key={f} className="truncate" title={f}>
                          {f}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
            </div>
          )}
        </div>
      )}

      <div className="flex items-start gap-3 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3">
        <Checkbox
          id="mirrorNasDeletions"
          checked={mirrorDeletions}
          disabled={running}
          onCheckedChange={(checked) => onMirrorDeletionsChange(checked === true)}
          className="mt-0.5"
        />
        <div className="space-y-0.5">
          <Label
            htmlFor="mirrorNasDeletions"
            className="cursor-pointer text-xs font-semibold text-foreground"
          >
            Mirror NAS deletions
          </Label>
          <p className="text-[11px] text-muted-foreground">
            Off by default (Safe Merge): local presets removed on NAS are kept. Enable to also
            delete local presets removed on the NAS since your last sync.
          </p>
        </div>
      </div>

      {running && (
        <div className="space-y-2 border-t border-border pt-3">
          <div className="flex items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
              <Loader2 className="size-4 shrink-0 animate-spin" strokeWidth={1.75} />
              <span className="truncate">
                {cancelling
                  ? "Cancelling and cleaning up..."
                  : progress?.message || "Syncing global presets..."}
              </span>
            </span>
            <div className="flex shrink-0 items-center gap-2 font-mono text-[11px] text-muted-foreground tabular-nums">
              {progressPct !== null && progress && (
                <span>
                  {progressPct}% ({formatBytes(progress.bytes_processed)} /{" "}
                  {formatBytes(progress.total_bytes)})
                </span>
              )}
              {progress && progress.rate_mb_s > 0.05 && (
                <span className="text-info-foreground">{progress.rate_mb_s.toFixed(1)} MB/s</span>
              )}
            </div>
          </div>
          {progressPct !== null ? (
            <Progress value={Math.max(2, progressPct)} className="h-2" />
          ) : (
            <Progress value={100} className="h-2 animate-pulse" />
          )}
        </div>
      )}

      {pushReport && (
        <Alert variant="positive">
          <CheckCircle2 className="size-4" strokeWidth={1.75} />
          <AlertTitle className="text-xs font-semibold">Pushed Global Presets to NAS</AlertTitle>
          <AlertDescription className="text-[11px] tabular-nums">
            Archived <span className="font-mono">{pushReport.file_count}</span> file(s) (
            {formatBytes(pushReport.compressed_bytes)}) as{" "}
            <code className="font-mono">{pushReport.archive_filename}</code>.
            {pushReport.machine_prefs_backed_up && " Per-machine preferences backed up."}
            {pushReport.pruned_archives.length > 0 &&
              ` Pruned ${pushReport.pruned_archives.length} older archive(s).`}
          </AlertDescription>
        </Alert>
      )}

      {pullReport && (
        <div className="space-y-2.5">
          <Alert variant="info">
            <CheckCircle2 className="size-4" strokeWidth={1.75} />
            <AlertTitle className="text-xs font-semibold">
              Pull &amp; 3-Way Merge Complete
            </AlertTitle>
            <AlertDescription className="text-[11px] tabular-nums">
              Applied <span className="font-mono">{pullReport.applied_count}</span> file(s), removed{" "}
              <span className="font-mono">{pullReport.deleted_count}</span> file(s), saved{" "}
              <span className="font-mono">{pullReport.conflict_files.length}</span> conflict
              copy(s). A local pre-pull rollback snapshot was saved automatically.
            </AlertDescription>
          </Alert>
          <PresetsConflictList conflictFiles={pullReport.conflict_files} />
        </div>
      )}
    </div>
  );
};
