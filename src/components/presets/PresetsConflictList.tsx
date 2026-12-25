import { AlertTriangle } from "lucide-react";
import type React from "react";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";

interface PresetsConflictListProps {
  conflictFiles: string[];
}

export const PresetsConflictList: React.FC<PresetsConflictListProps> = ({ conflictFiles }) => {
  if (conflictFiles.length === 0) return null;

  return (
    <Alert variant="warning">
      <AlertTriangle className="size-4" strokeWidth={1.75} />
      <AlertTitle className="text-xs font-semibold tabular-nums">
        Conflict Copies Saved for Review ({conflictFiles.length})
      </AlertTitle>
      <AlertDescription className="space-y-1.5 text-[11px]">
        <p>
          Your local versions were kept intact. Incoming NAS versions were saved alongside them for
          review in Lightroom Classic:
        </p>
        <ul className="list-inside list-disc space-y-0.5 font-mono">
          {conflictFiles.map((cf) => (
            <li key={cf} className="break-all">
              {cf}
            </li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  );
};
