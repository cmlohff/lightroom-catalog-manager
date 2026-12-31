import { AlertCircle, CloudUpload, Download, Laptop, Lock } from "lucide-react";
import type React from "react";
import type { CatalogInfo } from "../../types";
import { Button } from "../ui/button";

interface CatalogCardBannersProps {
  catalog: CatalogInfo;
  disabled: boolean;
  nasReachable: boolean;
  onPullCheckin: (catalog: CatalogInfo) => void;
  onViewBackups: (catalog: CatalogInfo) => void;
}

const formatShortDate = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.split("T")[0];
  return d.toLocaleDateString();
};

export const CatalogCardBanners: React.FC<CatalogCardBannersProps> = ({
  catalog,
  disabled,
  nasReachable,
  onPullCheckin,
  onViewBackups,
}) => {
  const status = catalog.checkout_status;
  const isCheckedOutHere = status.state === "CheckedOutHere";
  const isCheckedOutElsewhere = status.state === "CheckedOutElsewhere";
  const isCheckinPendingPull = status.state === "CheckinPendingPull";

  return (
    <>
      {isCheckedOutHere && (
        <div className="space-y-0.5 rounded-[var(--ui-radius-btn)] border border-info-foreground/20 bg-info px-2.5 py-2 text-xs text-info-foreground">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 font-medium">
              <Laptop className="size-3.5 shrink-0" strokeWidth={1.75} />
              Checked Out to This PC
            </span>
            <span className="font-mono text-[10px] tabular-nums opacity-85">
              {formatShortDate(status.lease.checked_out_at)}
            </span>
          </div>
          {status.lease.note && (
            <p className="truncate text-[11px] opacity-85" title={status.lease.note}>
              Note: {status.lease.note}
            </p>
          )}
        </div>
      )}

      {isCheckedOutElsewhere && (
        <div className="space-y-1 rounded-[var(--ui-radius-btn)] border border-warning-foreground/20 bg-warning px-2.5 py-2 text-xs text-warning-foreground">
          <div className="flex items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-1.5 font-medium">
              <Lock className="size-3.5 shrink-0" strokeWidth={1.75} />
              <span className="truncate">
                {status.lease.checked_out_by_name} ({formatShortDate(status.lease.checked_out_at)})
              </span>
            </span>
            <span className="shrink-0 font-mono text-[10px] uppercase opacity-80">Leased</span>
          </div>
          {status.lease.note && (
            <p className="truncate text-[11px] opacity-85" title={status.lease.note}>
              Trip: {status.lease.note}
            </p>
          )}
        </div>
      )}

      {isCheckinPendingPull && (
        <div className="flex items-center justify-between gap-2 rounded-[var(--ui-radius-btn)] border border-positive-foreground/20 bg-positive px-2.5 py-2 text-xs text-positive-foreground">
          <span className="truncate font-medium">
            Check-In from {status.checkin.checked_in_by_name}
          </span>
          <Button
            size="xs"
            variant="secondary"
            onClick={() => onPullCheckin(catalog)}
            disabled={disabled || catalog.is_locked || !nasReachable}
            className="shrink-0 gap-1"
          >
            <Download className="size-3.5" strokeWidth={1.75} />
            Pull Latest
          </Button>
        </div>
      )}

      {!catalog.is_nas_only && nasReachable && catalog.pending_nas_push_count > 0 && (
        <button
          type="button"
          onClick={() => onViewBackups(catalog)}
          className="flex w-full items-center justify-between rounded-[var(--ui-radius-btn)] border border-info-foreground/20 bg-info px-2.5 py-1.5 text-left text-xs text-info-foreground transition-opacity hover:opacity-90"
        >
          <span className="flex items-center gap-1.5 font-medium tabular-nums">
            <CloudUpload className="size-3.5 shrink-0" strokeWidth={1.75} />
            {catalog.pending_nas_push_count === 1
              ? "1 backup pending NAS sync"
              : `${catalog.pending_nas_push_count} backups pending NAS sync`}
          </span>
          <span className="text-[11px] font-semibold underline">Push</span>
        </button>
      )}

      {catalog.quarantined_files_exist && (
        <div className="flex items-center justify-between rounded-[var(--ui-radius-btn)] border border-warning-foreground/20 bg-warning px-2.5 py-1.5 text-xs text-warning-foreground">
          <span className="flex items-center gap-1.5 font-medium">
            <AlertCircle className="size-3.5 shrink-0" strokeWidth={1.75} />
            Quarantined files exist
          </span>
          <button
            type="button"
            onClick={() => onViewBackups(catalog)}
            className="text-[11px] font-semibold underline hover:opacity-80"
          >
            Manage
          </button>
        </div>
      )}
    </>
  );
};
