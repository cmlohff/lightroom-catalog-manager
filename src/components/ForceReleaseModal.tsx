import React, { useState } from "react";
import { AlertTriangle, ShieldAlert, Unlock, X } from "lucide-react";
import { CatalogInfo } from "../types";
import { api } from "../services/ipc";

interface ForceReleaseModalProps {
  catalog: CatalogInfo | null;
  onClose: () => void;
  onSuccess: () => void;
}

export const ForceReleaseModal: React.FC<ForceReleaseModalProps> = ({
  catalog,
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
    setError(null);
    try {
      await api.forceReleaseLease(catalog.catalog_name);
      onSuccess();
      onClose();
    } catch (err: any) {
      setError(typeof err === "string" ? err : err.message || "Failed to release lease");
    } finally {
      setReleasing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-surface-card border border-surface-border rounded-2xl w-full max-w-md shadow-2xl overflow-hidden flex flex-col">
        <div className="px-6 py-4 border-b border-surface-border flex items-center justify-between">
          <div className="flex items-center space-x-2.5">
            <div className="p-2 rounded-lg bg-brand-alert/15 text-brand-alert border border-brand-alert/30">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-semibold text-base text-ink-primary">Force Release Checkout Lease</h2>
              <p className="text-xs text-ink-muted font-mono">{catalog.catalog_name}</p>
            </div>
          </div>
          <button
            onClick={onClose}
            disabled={releasing}
            className="p-1.5 rounded-lg text-ink-muted hover:text-ink-primary hover:bg-surface-dark transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-4 text-xs">
          <div className="p-3.5 rounded-lg bg-brand-alert/10 border border-brand-alert/30 text-ink-secondary space-y-1.5">
            <div className="flex items-center gap-1.5 text-brand-alert font-semibold">
              <AlertTriangle className="w-4 h-4" />
              Emergency Recovery Only
            </div>
            <p className="leading-relaxed">
              Only force-release a lease if the checked-out machine{" "}
              {lease ? (
                <>
                  (<strong className="text-ink-primary">{lease.checked_out_by_name}</strong>, since{" "}
                  {new Date(lease.checked_out_at).toLocaleDateString()})
                </>
              ) : null}{" "}
              is lost, broken, or permanently unavailable. Any un-synced edits on that machine will not
              be merged automatically.
            </p>
          </div>

          {error && (
            <div className="p-3 rounded-lg bg-brand-alert/15 border border-brand-alert/30 text-brand-alert">
              {error}
            </div>
          )}

          <div className="space-y-1.5">
            <label className="text-ink-secondary block">
              Type <code className="font-mono text-ink-primary font-semibold">{catalog.catalog_name}</code>{" "}
              to confirm:
            </label>
            <input
              type="text"
              value={confirmText}
              disabled={releasing}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder={catalog.catalog_name}
              className="w-full px-3 py-2 rounded-lg bg-surface-dark border border-surface-border text-ink-primary placeholder-ink-muted font-mono focus:outline-none focus:border-brand-alert"
            />
          </div>
        </div>

        <div className="px-6 py-4 bg-surface-dark border-t border-surface-border flex items-center justify-end space-x-3">
          <button
            onClick={onClose}
            disabled={releasing}
            className="px-4 py-2 rounded-lg bg-surface-card hover:bg-surface-border border border-surface-border text-ink-secondary hover:text-ink-primary text-xs font-medium transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={handleRelease}
            disabled={!matchesExactName || releasing}
            className="px-4 py-2 rounded-lg bg-brand-alert hover:bg-brand-alert/90 text-white text-xs font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5"
          >
            <Unlock className="w-3.5 h-3.5" />
            {releasing ? "Releasing..." : "Force Release Lease"}
          </button>
        </div>
      </div>
    </div>
  );
};
