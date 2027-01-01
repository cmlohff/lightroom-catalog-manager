import { AlertTriangle, ShieldAlert, Unlock } from "lucide-react";
import type React from "react";
import { useState } from "react";
import { formatIpcError } from "../../lib/errors";
import { api } from "../../services/ipc";
import type { CatalogInfo } from "../../types";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { toast } from "../ui/sonner";

interface ForceReleaseModalProps {
  catalog: CatalogInfo | null;
  onRunningChange?: (running: boolean) => void;
  onClose: () => void;
  onSuccess: () => void;
}

export const ForceReleaseModal: React.FC<ForceReleaseModalProps> = ({
  catalog,
  onRunningChange,
  onClose,
  onSuccess,
}) => {
  const [confirmText, setConfirmText] = useState("");
  const [releasing, setReleasing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!catalog) return null;

  const lease =
    catalog.checkout_status.state === "CheckedOutElsewhere" ||
    catalog.checkout_status.state === "CheckedOutHere"
      ? catalog.checkout_status.lease
      : null;

  const matchesExactName = confirmText.trim() === catalog.catalog_name;

  const handleRelease = async () => {
    if (!matchesExactName) return;
    setReleasing(true);
    onRunningChange?.(true);
    setError(null);
    try {
      await api.forceReleaseLease(catalog.catalog_name);
      toast.success(`Released lease for ${catalog.catalog_name}`);
      onSuccess();
      onClose();
    } catch (err: unknown) {
      setError(formatIpcError(err, "Failed to release lease"));
    } finally {
      setReleasing(false);
      onRunningChange?.(false);
    }
  };

  return (
    <Dialog
      open={Boolean(catalog)}
      onOpenChange={(open) => {
        if (!open && !releasing) onClose();
      }}
    >
      <DialogContent
        showCloseButton={!releasing}
        onInteractOutside={(e) => {
          if (releasing) e.preventDefault();
        }}
        onEscapeKeyDown={(e) => {
          if (releasing) e.preventDefault();
        }}
        className="max-w-md gap-0 overflow-hidden border-border bg-card p-0 text-card-foreground sm:max-w-md"
      >
        <DialogHeader className="border-b border-border px-6 py-4 pr-12">
          <div className="flex items-center gap-2.5">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-[var(--ui-radius-btn)] border border-border bg-alert text-alert-foreground">
              <ShieldAlert className="size-5" strokeWidth={1.75} />
            </div>
            <div className="min-w-0">
              <DialogTitle className="text-[15px] font-semibold">
                Force Release Checkout Lease
              </DialogTitle>
              <DialogDescription className="truncate font-mono text-xs">
                {catalog.catalog_name}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="space-y-4 px-6 py-5 text-xs">
          <Alert variant="destructive">
            <AlertTriangle className="size-4" strokeWidth={1.75} />
            <AlertTitle className="text-xs font-semibold">Emergency Recovery Only</AlertTitle>
            <AlertDescription className="text-xs leading-relaxed">
              Only force-release a lease if the checked-out machine{" "}
              {lease ? (
                <>
                  (<strong className="font-semibold">{lease.checked_out_by_name}</strong>, since{" "}
                  <span className="font-mono tabular-nums">
                    {new Date(lease.checked_out_at).toLocaleDateString()}
                  </span>
                  )
                </>
              ) : null}{" "}
              is lost, broken, or permanently unavailable. Un-synced edits on that machine will not
              be merged automatically.
            </AlertDescription>
          </Alert>

          {error && (
            <Alert variant="destructive">
              <AlertTriangle className="size-4" strokeWidth={1.75} />
              <AlertDescription className="font-mono text-xs">{error}</AlertDescription>
            </Alert>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="forceReleaseConfirm" className="block text-xs text-muted-foreground">
              Type{" "}
              <code className="font-mono font-semibold text-foreground">
                {catalog.catalog_name}
              </code>{" "}
              to confirm:
            </Label>
            <Input
              id="forceReleaseConfirm"
              type="text"
              value={confirmText}
              disabled={releasing}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder={catalog.catalog_name}
              className="h-8 bg-card font-mono text-xs"
            />
          </div>
        </div>

        <DialogFooter className="border-t border-border bg-muted/40 px-6 py-3.5">
          <Button variant="outline" className="h-9" onClick={onClose} disabled={releasing}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            className="h-9"
            onClick={handleRelease}
            disabled={!matchesExactName || releasing}
          >
            <Unlock className="size-4" strokeWidth={1.75} />
            {releasing ? "Releasing..." : "Force Release Lease"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
