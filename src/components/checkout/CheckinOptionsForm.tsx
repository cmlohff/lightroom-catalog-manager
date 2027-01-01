import { ArrowUpFromLine, FolderOpen, HardDrive, ShieldCheck } from "lucide-react";
import type React from "react";
import type { CatalogMediaSummary, CheckoutLease, PresetsDiffSummary } from "../../types";
import { formatBytes } from "../../utils/format";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Label } from "../ui/label";

interface CheckinOptionsFormProps {
  lease: CheckoutLease | null;
  mediaSummary: CatalogMediaSummary | null;
  syncRawsToNas: boolean;
  ssdRootOverride: string;
  verifyBlake3: boolean;
  showPushPresetsOption: boolean;
  pushPresets: boolean;
  presetsStatus: PresetsDiffSummary | null;
  running: boolean;
  onSyncRawsToNasChange: (checked: boolean) => void;
  onSsdRootOverrideChange: (value: string) => void;
  onBrowseSsdOverride: () => void;
  onVerifyBlake3Change: (checked: boolean) => void;
  onPushPresetsChange: (checked: boolean) => void;
}

export const CheckinOptionsForm: React.FC<CheckinOptionsFormProps> = ({
  lease,
  mediaSummary,
  syncRawsToNas,
  ssdRootOverride,
  verifyBlake3,
  showPushPresetsOption,
  pushPresets,
  presetsStatus,
  running,
  onSyncRawsToNasChange,
  onSsdRootOverrideChange,
  onBrowseSsdOverride,
  onVerifyBlake3Change,
  onPushPresetsChange,
}) => {
  return (
    <>
      {lease && (
        <div className="space-y-1.5 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground">Checked Out By</span>
            <span className="font-semibold text-foreground">{lease.checked_out_by_name}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground">Checked Out At</span>
            <span className="font-mono text-foreground/90 tabular-nums">
              {new Date(lease.checked_out_at).toLocaleString()}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground">Base Backup</span>
            <span className="truncate font-mono text-foreground/90">
              {lease.base_backup_filename}
            </span>
          </div>
          {lease.note && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">Trip Note</span>
              <span className="font-medium text-info-foreground">{lease.note}</span>
            </div>
          )}
        </div>
      )}

      {mediaSummary?.has_ssd_folders && (
        <div className="space-y-2 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3">
          <div className="flex items-start gap-2.5">
            <Checkbox
              id="syncRawsToNasCheckin"
              checked={syncRawsToNas}
              disabled={running}
              onCheckedChange={(c) => onSyncRawsToNasChange(c === true)}
              className="mt-0.5"
            />
            <div className="flex-1 space-y-1">
              <Label
                htmlFor="syncRawsToNasCheckin"
                className="cursor-pointer text-xs font-semibold text-foreground"
              >
                <HardDrive className="size-3.5 text-positive-foreground" strokeWidth={1.75} />
                Sync Travel SSD RAWs to NAS &amp; Remap Paths before Check-In
              </Label>
              <p className="text-[11px] text-muted-foreground">
                {mediaSummary.total_files_to_return_to_nas > 0 ? (
                  <>
                    <ArrowUpFromLine className="mr-1 inline size-3" strokeWidth={1.75} />
                    <strong>{mediaSummary.total_files_to_return_to_nas}</strong> new/updated file(s)
                    ({formatBytes(mediaSummary.total_bytes_to_return_to_nas)}) will be copied{" "}
                    <strong className="text-foreground">SSD → NAS</strong> and remapped before
                    snapshotting.
                  </>
                ) : (
                  "All SSD-rooted RAWs are already on the NAS; catalog paths will be remapped back to NAS before snapshotting."
                )}
              </p>
              {mediaSummary.total_unreferenced_nas_files > 0 && (
                <p className="text-[11px] text-warning-foreground">
                  Note: {mediaSummary.total_unreferenced_nas_files} unreferenced file(s) remain on
                  the NAS (never auto-deleted).
                </p>
              )}
            </div>
          </div>

          {syncRawsToNas && (
            <div className="space-y-2 border-t border-border/60 pt-2 pl-6">
              <div className="flex items-center gap-1.5">
                <Input
                  type="text"
                  value={ssdRootOverride}
                  disabled={running}
                  onChange={(e) => onSsdRootOverrideChange(e.target.value)}
                  placeholder="Travel SSD Photo Root (e.g. D:\Photos)"
                  className="h-7 flex-1 bg-card font-mono text-[11px]"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={running}
                  onClick={onBrowseSsdOverride}
                >
                  <FolderOpen className="size-3" strokeWidth={1.75} />
                  Browse
                </Button>
              </div>
              <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <Checkbox
                  id="checkinVerifyBlake3"
                  checked={verifyBlake3}
                  disabled={running}
                  onCheckedChange={(c) => onVerifyBlake3Change(c === true)}
                />
                <Label
                  htmlFor="checkinVerifyBlake3"
                  className="cursor-pointer text-[11px] font-normal text-muted-foreground"
                >
                  <ShieldCheck className="size-3 text-positive-foreground" strokeWidth={1.75} />
                  Verify copied RAWs with BLAKE3 read-back
                </Label>
              </div>
            </div>
          )}
        </div>
      )}

      {showPushPresetsOption && (
        <div className="flex items-start gap-3 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3">
          <Checkbox
            id="pushGlobalPresetsCheckin"
            checked={pushPresets}
            disabled={running}
            onCheckedChange={(checked) => onPushPresetsChange(checked === true)}
            className="mt-0.5"
          />
          <div className="space-y-0.5">
            <Label
              htmlFor="pushGlobalPresetsCheckin"
              className="cursor-pointer text-xs font-semibold text-foreground"
            >
              Also push local Global Presets &amp; Profiles to NAS
            </Label>
            <p className="text-[11px] text-muted-foreground">
              Local preset changes detected ({presetsStatus?.status}). Pushes an integrity-verified
              snapshot right after catalog check-in completes.
            </p>
          </div>
        </div>
      )}
    </>
  );
};
