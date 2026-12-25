import { AlertCircle, Trash2 } from "lucide-react";
import type React from "react";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { Button } from "../ui/button";

interface QuarantineTabProps {
  quarantinedFiles: string[];
  disabled: boolean;
  onDeleteQuarantine: () => void;
}

export const QuarantineTab: React.FC<QuarantineTabProps> = ({
  quarantinedFiles,
  disabled,
  onDeleteQuarantine,
}) => {
  if (quarantinedFiles.length === 0) {
    return (
      <div className="rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-8 text-center text-xs text-muted-foreground">
        No quarantined files exist for this catalog.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <Alert variant="warning">
        <AlertCircle className="size-4" strokeWidth={1.75} />
        <AlertTitle className="text-xs font-semibold">
          {quarantinedFiles.length} Quarantined Item{quarantinedFiles.length === 1 ? "" : "s"} Found
        </AlertTitle>
        <AlertDescription className="text-xs">
          Verify your restored catalog opens cleanly in Lightroom Classic before deleting these
          safety copies.
        </AlertDescription>
      </Alert>

      <div className="ui-scroll max-h-72 space-y-1 overflow-y-auto rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3">
        {quarantinedFiles.map((q) => (
          <div key={q} className="truncate font-mono text-[11px] text-foreground/90" title={q}>
            {q}
          </div>
        ))}
      </div>

      <div className="flex justify-end">
        <Button
          variant="destructive"
          size="sm"
          className="h-8 text-xs"
          onClick={onDeleteQuarantine}
          disabled={disabled}
        >
          <Trash2 className="size-4" strokeWidth={1.75} />
          Delete Quarantined Files
        </Button>
      </div>
    </div>
  );
};
