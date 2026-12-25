import { ChevronDown, ChevronRight, FileText, FolderOpen, RefreshCw } from "lucide-react";
import type React from "react";
import { cn } from "@/lib/utils";
import { Button } from "../ui/button";

interface DiagnosticsTabProps {
  showLogs: boolean;
  recentLogs: string[];
  loadingLogs: boolean;
  onToggleLogs: () => void;
  onRefreshLogs: () => void;
  onOpenLogsFolder: () => void;
}

export const DiagnosticsTab: React.FC<DiagnosticsTabProps> = ({
  showLogs,
  recentLogs,
  loadingLogs,
  onToggleLogs,
  onRefreshLogs,
  onOpenLogsFolder,
}) => (
  <div className="space-y-2.5 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3.5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
        <FileText className="size-3.5 text-info-foreground" strokeWidth={1.75} />
        <span>Diagnostics &amp; Rotating Logs</span>
      </div>
      <div className="flex items-center gap-1.5">
        <Button
          type="button"
          variant="outline"
          size="xs"
          className="h-7 gap-1 px-2 text-[11px]"
          onClick={onToggleLogs}
        >
          {showLogs ? (
            <ChevronDown className="size-3.5" strokeWidth={1.75} />
          ) : (
            <ChevronRight className="size-3.5" strokeWidth={1.75} />
          )}
          Recent Logs
        </Button>
        <Button
          type="button"
          variant="outline"
          size="xs"
          className="h-7 gap-1 px-2 text-[11px]"
          onClick={onOpenLogsFolder}
        >
          <FolderOpen className="size-3.5" strokeWidth={1.75} />
          Open Logs Folder
        </Button>
      </div>
    </div>
    <p className="text-[11px] text-muted-foreground">
      Daily rotating logs in{" "}
      <code className="font-mono text-foreground">%APPDATA%\LightroomCatalogManager\logs</code> (14
      days retained).
    </p>

    {showLogs && (
      <div className="space-y-1.5 border-t border-border/60 pt-2">
        <div className="flex items-center justify-between">
          <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground tabular-nums">
            Latest Entries ({recentLogs.length})
          </span>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={onRefreshLogs}
            disabled={loadingLogs}
            className="h-6 gap-1 px-2 text-[11px]"
          >
            <RefreshCw className={cn("size-3", loadingLogs && "animate-spin")} strokeWidth={1.75} />
            Refresh
          </Button>
        </div>
        <pre className="ui-scroll max-h-36 overflow-y-auto whitespace-pre-wrap break-all rounded-[var(--ui-radius-btn)] border border-border bg-card p-2.5 font-mono text-[10px] text-foreground/85">
          {loadingLogs
            ? "Loading logs..."
            : recentLogs.length > 0
              ? recentLogs.join("\n")
              : "No log entries yet."}
        </pre>
      </div>
    )}
  </div>
);
