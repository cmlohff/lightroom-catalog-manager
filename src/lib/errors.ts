export function formatIpcError(err: unknown, fallback = "Unexpected error"): string {
  if (typeof err === "string") {
    return err.trim() || fallback;
  }
  if (err instanceof Error) {
    return err.message.trim() || fallback;
  }
  if (typeof err === "object" && err !== null && "message" in err) {
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === "string" && msg.trim()) {
      return msg.trim();
    }
  }
  return fallback;
}
