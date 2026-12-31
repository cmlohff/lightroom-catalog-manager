import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useCancellableOperation } from "../hooks/useCancellableOperation";
import { api } from "../services/ipc";

vi.mock("../services/ipc", () => ({
  api: {
    cancelOperation: vi.fn(),
  },
}));

describe("useCancellableOperation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("resets cancelling to false when cancelOperation returns false", async () => {
    vi.mocked(api.cancelOperation).mockResolvedValue(false);

    const { result } = renderHook(() => useCancellableOperation());
    let resolveTask: (() => void) | undefined;
    const pendingTask = new Promise<void>((resolve) => {
      resolveTask = resolve;
    });

    let runPromise: Promise<unknown> | undefined;
    act(() => {
      runPromise = result.current.run(() => pendingTask);
    });

    expect(result.current.running).toBe(true);

    await act(async () => {
      await result.current.cancel();
    });

    expect(api.cancelOperation).toHaveBeenCalledTimes(1);
    expect(result.current.cancelling).toBe(false);

    await act(async () => {
      resolveTask?.();
      await runPromise;
    });
  });

  it("resets cancelling to false when cancelOperation rejects", async () => {
    vi.mocked(api.cancelOperation).mockRejectedValue(new Error("IPC error"));
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const { result } = renderHook(() => useCancellableOperation());
    let resolveTask: (() => void) | undefined;
    const pendingTask = new Promise<void>((resolve) => {
      resolveTask = resolve;
    });

    let runPromise: Promise<unknown> | undefined;
    act(() => {
      runPromise = result.current.run(() => pendingTask);
    });

    await act(async () => {
      await result.current.cancel();
    });

    expect(result.current.cancelling).toBe(false);

    await act(async () => {
      resolveTask?.();
      await runPromise;
    });
    consoleSpy.mockRestore();
  });
});
