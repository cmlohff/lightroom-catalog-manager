import { EyeOff, HardDrive, Layers, Server } from "lucide-react";
import type React from "react";
import type { CatalogInfo } from "../../types";
import { formatBytes } from "../../utils/format";
import { Badge } from "../ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";

interface CatalogCardMetricsProps {
  catalog: CatalogInfo;
  nasTooltip: string;
}

export const CatalogCardMetrics: React.FC<CatalogCardMetricsProps> = ({ catalog, nasTooltip }) => {
  const totalDbBytes = catalog.lrcat_size_bytes + catalog.lrcat_data_size_bytes;

  return (
    <>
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
              <TooltipContent side="top">Local backups stored in Backups/ subfolder</TooltipContent>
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
    </>
  );
};
