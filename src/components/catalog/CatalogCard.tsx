import { Database, Lock, Server, Sliders } from "lucide-react";
import type React from "react";
import type { CatalogInfo } from "../../types";
import { Badge } from "../ui/badge";
import { Card, CardAction, CardContent, CardFooter, CardHeader, CardTitle } from "../ui/card";
import { Separator } from "../ui/separator";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";
import { CatalogCardActions } from "./CatalogCardActions";
import { CatalogCardBanners } from "./CatalogCardBanners";
import { CatalogCardMetrics } from "./CatalogCardMetrics";

interface CatalogCardProps {
  catalog: CatalogInfo;
  disabled: boolean;
  nasReachable: boolean;
  nasTargetPath?: string;
  hasPhotoRootsConfigured?: boolean;
  onSnapshot: (catalog: CatalogInfo) => void;
  onRestore: (catalog: CatalogInfo) => void;
  onViewBackups: (catalog: CatalogInfo) => void;
  onCheckout: (catalog: CatalogInfo) => void;
  onCheckin: (catalog: CatalogInfo) => void;
  onPullCheckin: (catalog: CatalogInfo) => void;
  onForceRelease: (catalog: CatalogInfo) => void;
  onTravelMedia?: (catalog: CatalogInfo) => void;
}

export const CatalogCard: React.FC<CatalogCardProps> = ({
  catalog,
  disabled,
  nasReachable,
  nasTargetPath,
  hasPhotoRootsConfigured = false,
  onSnapshot,
  onRestore,
  onViewBackups,
  onCheckout,
  onCheckin,
  onPullCheckin,
  onForceRelease,
  onTravelMedia,
}) => {
  const status = catalog.checkout_status;
  const isCheckedOutHere = status.state === "CheckedOutHere";
  const isCheckedOutElsewhere = status.state === "CheckedOutElsewhere";
  const isCheckinPendingPull = status.state === "CheckinPendingPull";

  const canCheckout =
    !disabled && !catalog.is_locked && nasReachable && catalog.nas_backup_count > 0;

  const nasTooltip = nasTargetPath?.trim()
    ? `NAS backup target (${nasTargetPath.trim()})`
    : "NAS backup target";

  const borderTone = isCheckedOutHere
    ? "border-info-foreground/35"
    : isCheckedOutElsewhere
      ? "border-warning-foreground/35"
      : isCheckinPendingPull
        ? "border-positive-foreground/35"
        : "border-border";

  return (
    <Card className={`gap-0 py-0 transition-colors hover:border-foreground/25 ${borderTone}`}>
      <CardHeader className="gap-1.5 px-4 pt-4 pb-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <div
            className={`mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-[var(--ui-radius-btn)] border border-border ${
              catalog.is_nas_only ? "bg-info text-info-foreground" : "bg-muted text-foreground"
            }`}
          >
            {catalog.is_nas_only ? (
              <Server className="size-4" strokeWidth={1.75} />
            ) : (
              <Database className="size-4" strokeWidth={1.75} />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <CardTitle className="flex items-center gap-1.5 truncate text-[15px] font-semibold tracking-tight text-foreground">
              <span className="truncate">{catalog.catalog_name}</span>
              {catalog.is_locked && (
                <Badge variant="warning" className="shrink-0 gap-1 px-1.5 py-0 text-[10px]">
                  <Lock className="size-3" strokeWidth={1.75} />
                  Locked
                </Badge>
              )}
            </CardTitle>
            <Tooltip>
              <TooltipTrigger asChild>
                <p className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                  {catalog.is_nas_only ? `Target: ${catalog.catalog_dir}` : catalog.catalog_dir}
                </p>
              </TooltipTrigger>
              <TooltipContent side="top" className="max-w-sm break-all font-mono text-[11px]">
                {catalog.catalog_dir}
              </TooltipContent>
            </Tooltip>
          </div>
        </div>

        {(catalog.is_nas_only || catalog.has_local_presets) && (
          <CardAction className="flex items-center gap-1">
            {catalog.is_nas_only && (
              <Badge variant="info" className="px-1.5 py-0.5 text-[10px]">
                NAS Only
              </Badge>
            )}
            {catalog.has_local_presets && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Badge
                    variant="secondary"
                    className="gap-1 border border-border px-1.5 py-0.5 text-[10px]"
                  >
                    <Sliders className="size-3" strokeWidth={1.75} />
                    Presets
                  </Badge>
                </TooltipTrigger>
                <TooltipContent side="top">
                  Contains custom presets in Lightroom Settings/ folder
                </TooltipContent>
              </Tooltip>
            )}
          </CardAction>
        )}
      </CardHeader>

      <CardContent className="flex-1 space-y-2.5 px-4 pb-3">
        <CatalogCardBanners
          catalog={catalog}
          disabled={disabled}
          nasReachable={nasReachable}
          onPullCheckin={onPullCheckin}
          onViewBackups={onViewBackups}
        />
        <CatalogCardMetrics catalog={catalog} nasTooltip={nasTooltip} />
      </CardContent>

      <Separator />

      <CardFooter className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <CatalogCardActions
          catalog={catalog}
          disabled={disabled}
          nasReachable={nasReachable}
          hasPhotoRootsConfigured={hasPhotoRootsConfigured}
          canCheckout={canCheckout}
          isCheckedOutHere={isCheckedOutHere}
          isCheckedOutElsewhere={isCheckedOutElsewhere}
          onSnapshot={onSnapshot}
          onRestore={onRestore}
          onViewBackups={onViewBackups}
          onCheckout={onCheckout}
          onCheckin={onCheckin}
          onForceRelease={onForceRelease}
          onTravelMedia={onTravelMedia}
        />
      </CardFooter>
    </Card>
  );
};
