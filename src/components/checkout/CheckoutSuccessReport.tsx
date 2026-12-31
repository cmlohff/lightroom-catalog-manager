import { AlertTriangle, CheckCircle2 } from "lucide-react";
import type React from "react";
import type { CheckoutReport, PresetsPullReport } from "../../types";
import { formatBytes } from "../../utils/format";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";

interface CheckoutSuccessReportProps {
  report: CheckoutReport;
  presetsPullReport: PresetsPullReport | null;
  presetsWarning: string | null;
}

export const CheckoutSuccessReport: React.FC<CheckoutSuccessReportProps> = ({
  report,
  presetsPullReport,
  presetsWarning,
}) => {
  return (
    <div className="space-y-3">
      <Alert variant="info">
        <CheckCircle2 className="size-4" strokeWidth={1.75} />
        <AlertTitle className="text-sm font-semibold">Catalog Checked Out to This PC</AlertTitle>
        <AlertDescription className="text-xs">
          Exclusive NAS lease acquired and catalog verified at{" "}
          <code className="font-mono break-all">{report.local_catalog_dir}</code>.
        </AlertDescription>
      </Alert>

      {report.warning && (
        <Alert variant="warning">
          <AlertTriangle className="size-4" strokeWidth={1.75} />
          <AlertDescription className="text-xs">{report.warning}</AlertDescription>
        </Alert>
      )}

      {presetsWarning && (
        <Alert variant="warning">
          <AlertTriangle className="size-4" strokeWidth={1.75} />
          <AlertDescription className="text-xs">{presetsWarning}</AlertDescription>
        </Alert>
      )}

      <div className="space-y-1.5 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground">Base Backup</span>
          <span className="truncate font-mono text-foreground">
            {report.lease.base_backup_filename}
          </span>
        </div>
        {report.media_stage_report && (
          <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-1.5">
            <span className="text-muted-foreground">Travel RAWs Staged</span>
            <span className="font-mono text-positive-foreground tabular-nums">
              {report.media_stage_report.files_copied} copied (
              {formatBytes(report.media_stage_report.bytes_copied)}) ·{" "}
              {report.media_stage_report.roots_remapped} root(s) remapped
            </span>
          </div>
        )}
        <div className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground">Smart Previews</span>
          <span className="font-mono text-positive-foreground">
            {report.smart_previews_extracted ? "Extracted & Verified" : "Not Included"}
          </span>
        </div>
        {presetsPullReport && (
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground">Global Presets</span>
            <span className="font-mono text-positive-foreground tabular-nums">
              {presetsPullReport.applied_count} updated
              {presetsPullReport.conflict_files.length > 0
                ? `, ${presetsPullReport.conflict_files.length} conflict copy(s)`
                : ""}
            </span>
          </div>
        )}
        {report.lease.note && (
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground">Trip Note</span>
            <span className="text-foreground">{report.lease.note}</span>
          </div>
        )}
      </div>
    </div>
  );
};
