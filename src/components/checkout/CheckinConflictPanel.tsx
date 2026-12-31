import { AlertTriangle, CheckCircle2, Loader2, ShieldAlert } from "lucide-react";
import type React from "react";
import type { CheckinConflictReport } from "../../types";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { Checkbox } from "../ui/checkbox";
import { Label } from "../ui/label";

interface CheckinConflictPanelProps {
  checkingConflicts: boolean;
  preflightError: string | null;
  conflict: CheckinConflictReport | null;
  confirmOverwrite: boolean;
  running: boolean;
  onConfirmOverwriteChange: (checked: boolean) => void;
}

export const CheckinConflictPanel: React.FC<CheckinConflictPanelProps> = ({
  checkingConflicts,
  preflightError,
  conflict,
  confirmOverwrite,
  running,
  onConfirmOverwriteChange,
}) => {
  if (checkingConflicts) {
    return (
      <div className="flex items-center gap-2 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3 text-muted-foreground">
        <Loader2 className="size-4 animate-spin" strokeWidth={1.75} />
        <span>Running pre-flight NAS divergence check...</span>
      </div>
    );
  }

  if (preflightError) {
    return (
      <Alert variant="destructive">
        <AlertTriangle className="size-4" strokeWidth={1.75} />
        <AlertDescription className="font-mono text-xs">{preflightError}</AlertDescription>
      </Alert>
    );
  }

  if (conflict?.has_conflict) {
    return (
      <Alert variant="destructive" className="block space-y-3">
        <div className="flex items-start gap-2.5">
          <ShieldAlert className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
          <div className="space-y-1">
            <AlertTitle className="text-xs font-semibold">
              Conflict Detected: Newer NAS Backup(s) Found
            </AlertTitle>
            <AlertDescription className="space-y-1.5 text-xs">
              <p>
                One or more backups appeared on the NAS after your checkout base (
                <code className="font-mono">{conflict.base_backup_filename}</code>):
              </p>
              <ul className="list-inside list-disc space-y-0.5 font-mono text-[11px]">
                {conflict.newer_nas_backups.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            </AlertDescription>
          </div>
        </div>

        <div className="flex items-start gap-2 border-t border-alert-foreground/20 pt-2.5">
          <Checkbox
            id="confirmOverwrite"
            checked={confirmOverwrite}
            disabled={running}
            onCheckedChange={(checked) => onConfirmOverwriteChange(checked === true)}
            className="mt-0.5"
          />
          <Label
            htmlFor="confirmOverwrite"
            className="cursor-pointer text-xs font-normal leading-relaxed text-alert-foreground"
          >
            I understand another backup was created on the NAS and want to check in my local catalog
            as the newest version anyway.
          </Label>
        </div>
      </Alert>
    );
  }

  return (
    <Alert variant="positive">
      <CheckCircle2 className="size-4" strokeWidth={1.75} />
      <AlertDescription className="text-xs">
        No divergence conflicts detected on NAS. Ready to check in cleanly.
      </AlertDescription>
    </Alert>
  );
};
