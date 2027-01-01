import { FolderOpen, RefreshCw, Server } from "lucide-react";
import type React from "react";
import type { CatalogMediaSummary } from "../../types";
import { formatBytes } from "../../utils/format";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";

interface TravelMediaRootBarProps {
  ssdRootOverride: string;
  summary: CatalogMediaSummary | null;
  running: boolean;
  loading: boolean;
  onSsdRootChange: (value: string) => void;
  onRefresh: () => void;
  onBrowseSsd: () => void;
}

export const TravelMediaRootBar: React.FC<TravelMediaRootBarProps> = ({
  ssdRootOverride,
  summary,
  running,
  loading,
  onSsdRootChange,
  onRefresh,
  onBrowseSsd,
}) => {
  return (
    <div className="space-y-1.5 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor="travelSsdOverride" className="text-xs font-semibold text-foreground">
          Travel SSD Photo Root
        </Label>
        <div className="flex items-center gap-2">
          {summary?.ssd_free_bytes != null && (
            <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
              Free: {formatBytes(summary.ssd_free_bytes)}
            </span>
          )}
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={running || loading}
            onClick={onRefresh}
          >
            <RefreshCw className={`size-3 ${loading ? "animate-spin" : ""}`} strokeWidth={1.75} />
            Refresh
          </Button>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <Input
          id="travelSsdOverride"
          type="text"
          value={ssdRootOverride}
          disabled={running}
          onChange={(e) => onSsdRootChange(e.target.value)}
          onBlur={onRefresh}
          placeholder="e.g. D:\Photos"
          className="h-8 flex-1 bg-card font-mono text-xs"
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 shrink-0 text-xs"
          disabled={running}
          onClick={onBrowseSsd}
        >
          <FolderOpen className="size-3.5" strokeWidth={1.75} />
          Browse...
        </Button>
      </div>
      {summary && (
        <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px] text-muted-foreground">
          <span className="flex items-center gap-1 font-mono">
            <Server className="size-3 text-info-foreground" strokeWidth={1.75} />
            NAS: {summary.nas_photo_root || "Not configured"}{" "}
            <Badge
              variant={summary.nas_root_reachable ? "positive" : "warning"}
              className="ml-1 px-1.5 py-0 text-[10px]"
            >
              {summary.nas_root_reachable ? "Online" : "Offline"}
            </Badge>
          </span>
        </div>
      )}
    </div>
  );
};
