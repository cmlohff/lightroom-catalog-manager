import { Loader2 } from "lucide-react";
import type React from "react";
import type { ProgressEvent } from "../../types";
import { formatBytes } from "../../utils/format";
import { Progress } from "./progress";

interface OperationProgressProps {
  progress: ProgressEvent | null;
  progressPct: number;
  determinate: boolean;
  cancelling?: boolean;
  defaultMessage: string;
  cancellingMessage?: string;
  showByteDetails?: boolean;
}

export const OperationProgress: React.FC<OperationProgressProps> = ({
  progress,
  progressPct,
  determinate,
  cancelling = false,
  defaultMessage,
  cancellingMessage = "Cancelling operation and cleaning up...",
  showByteDetails = true,
}) => {
  return (
    <div className="space-y-2 border-t border-border pt-3">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
          <Loader2 className="size-4 shrink-0 animate-spin" strokeWidth={1.75} />
          <span className="truncate">
            {cancelling ? cancellingMessage : progress?.message || defaultMessage}
          </span>
        </span>
        {determinate && (
          <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
            {progressPct}%
          </span>
        )}
      </div>
      <Progress value={progressPct} className={`h-2 ${determinate ? "" : "animate-pulse"}`} />
      {showByteDetails && determinate && progress && (
        <div className="flex justify-between font-mono text-[11px] text-muted-foreground tabular-nums">
          <span>
            {formatBytes(progress.bytes_processed)} / {formatBytes(progress.total_bytes)}
          </span>
          {progress.rate_mb_s > 0 && <span>{progress.rate_mb_s.toFixed(1)} MB/s</span>}
        </div>
      )}
    </div>
  );
};
