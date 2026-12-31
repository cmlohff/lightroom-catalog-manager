import { useCallback, useRef, useState } from "react";
import { formatIpcError } from "../lib/errors";
import { api } from "../services/ipc";
import type { ProgressEvent } from "../types";

export interface UseCancellableOperationOptions {
  onRunningChange?: (running: boolean) => void;
  isCancelBlocked?: (progress: ProgressEvent | null) => boolean;
}

export function useCancellableOperation(options?: UseCancellableOperationOptions) {
  const { onRunningChange, isCancelBlocked } = options ?? {};
  const [running, setRunning] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const [progress, setProgress] = useState<ProgressEvent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const operationIdRef = useRef<string | null>(null);

  const resetFeedback = useCallback(() => {
    setError(null);
    setCancelled(false);
    setProgress(null);
  }, []);

  const run = useCallback(
    async <T>(
      task: (ctx: { opId: string; onProgress: (event: ProgressEvent) => void }) => Promise<T>,
      opts?: {
        fallbackError?: string;
        onCancelled?: () => void;
        onError?: (message: string) => void;
      },
    ): Promise<T | undefined> => {
      const opId = crypto.randomUUID();
      operationIdRef.current = opId;
      setError(null);
      setCancelled(false);
      setProgress(null);
      setRunning(true);
      setCancelling(false);
      onRunningChange?.(true);

      try {
        return await task({
          opId,
          onProgress: (event) => setProgress(event),
        });
      } catch (err: unknown) {
        const message = formatIpcError(err, opts?.fallbackError ?? "Operation failed");
        if (message === "OPERATION_CANCELLED") {
          setCancelled(true);
          opts?.onCancelled?.();
        } else {
          setError(message);
          opts?.onError?.(message);
        }
        return undefined;
      } finally {
        operationIdRef.current = null;
        setRunning(false);
        setCancelling(false);
        onRunningChange?.(false);
      }
    },
    [onRunningChange],
  );

  const cancel = useCallback(async () => {
    const opId = operationIdRef.current;
    if (!opId || cancelling || isCancelBlocked?.(progress)) return;
    setCancelling(true);
    try {
      const ok = await api.cancelOperation(opId);
      if (!ok) {
        setCancelling(false);
      }
    } catch (err) {
      console.error("Failed to cancel operation:", err);
      setCancelling(false);
    }
  }, [cancelling, isCancelBlocked, progress]);

  const progressPct =
    progress && progress.total_bytes > 0
      ? Math.min(100, Math.round((progress.bytes_processed / progress.total_bytes) * 100))
      : progress?.phase === "Complete"
        ? 100
        : null;

  return {
    running,
    setRunning,
    cancelling,
    setCancelling,
    cancelled,
    setCancelled,
    progress,
    setProgress,
    progressPct,
    error,
    setError,
    operationIdRef,
    resetFeedback,
    run,
    cancel,
  };
}
