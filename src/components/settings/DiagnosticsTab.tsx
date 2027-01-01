import {
  ArrowUpCircle,
  ChevronDown,
  ChevronRight,
  FileText,
  FolderOpen,
  RefreshCw,
} from "lucide-react";
import type React from "react";
import { cn } from "@/lib/utils";
import pkg from "../../../package.json";
import type { AppUpdaterState } from "../../hooks/useAppUpdater";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Label } from "../ui/label";

interface DiagnosticsTabProps {
  checkForUpdatesOnStartup: boolean;
  onCheckForUpdatesOnStartupChange: (enabled: boolean) => void;
  updater?: AppUpdaterState;
  onOpenUpdate?: () => void;
  showLogs: boolean;
  recentLogs: string[];
  loadingLogs: boolean;
  onToggleLogs: () => void;
  onRefreshLogs: () => void;
  onOpenLogsFolder: () => void;
}

export const DiagnosticsTab: React.FC<DiagnosticsTabProps> = ({
  checkForUpdatesOnStartup,
  onCheckForUpdatesOnStartupChange,
  updater,
  onOpenUpdate,
  showLogs,
  recentLogs,
  loadingLogs,
  onToggleLogs,
  onRefreshLogs,
  onOpenLogsFolder,
}) => {
  const checkingUpdates = updater?.status === "checking";

  return (
    <div className="space-y-3">
      <div className="space-y-2.5 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <ArrowUpCircle className="size-3.5 text-info-foreground" strokeWidth={1.75} />
            <span>Application Updates (v{pkg.version})</span>
          </div>
          <div className="flex items-center gap-1.5">
            {updater?.availableUpdate && onOpenUpdate && (
              <Button
                type="button"
                size="xs"
                className="h-7 gap-1 px-2 text-[11px]"
                onClick={onOpenUpdate}
              >
                <ArrowUpCircle className="size-3.5" strokeWidth={1.75} />
                View v{updater.availableUpdate.version}
              </Button>
            )}
            {updater && (
              <Button
                type="button"
                variant="outline"
                size="xs"
                className="h-7 gap-1 px-2 text-[11px]"
                disabled={checkingUpdates}
                onClick={() => void updater.checkForUpdates(true)}
              >
                <RefreshCw
                  className={cn("size-3.5", checkingUpdates && "animate-spin")}
                  strokeWidth={1.75}
                />
                {checkingUpdates ? "Checking..." : "Check for Updates"}
              </Button>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 pt-0.5">
          <Checkbox
            id="check-updates-startup"
            checked={checkForUpdatesOnStartup}
            onCheckedChange={(checked) => onCheckForUpdatesOnStartupChange(checked === true)}
          />
          <Label htmlFor="check-updates-startup" className="cursor-pointer text-xs font-normal">
            Check for updates automatically on startup
          </Label>
        </div>

        {updater?.status === "upToDate" && (
          <p className="text-[11px] text-positive-foreground">
            You are running the latest version (v{pkg.version}).
          </p>
        )}
        {updater?.status === "available" && updater.availableUpdate && (
          <p className="text-[11px] text-info-foreground">
            Version v{updater.availableUpdate.version} is available. Downloads only start when you
            click install.
          </p>
        )}
        {updater?.status === "error" && updater.error && (
          <p className="font-mono text-[11px] text-destructive">{updater.error}</p>
        )}
      </div>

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
          <code className="font-mono text-foreground">%APPDATA%\LightroomCatalogManager\logs</code>{" "}
          (14 days retained).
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
                <RefreshCw
                  className={cn("size-3", loadingLogs && "animate-spin")}
                  strokeWidth={1.75}
                />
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
    </div>
  );
};
