import { describe, expect, it } from "vitest";
import { formatBytes, getLocalDriveLabel } from "../utils/format";

describe("formatBytes", () => {
  it("formats zero and non-positive values as 0 B", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(-512)).toBe("0 B");
    expect(formatBytes(Number.NaN)).toBe("0 B");
  });

  it("formats bytes without decimals", () => {
    expect(formatBytes(512)).toBe("512 B");
  });

  it("formats KB, MB, GB, and TB accurately", () => {
    expect(formatBytes(1024)).toBe("1.0 KB");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(1024 * 1024)).toBe("1.0 MB");
    expect(formatBytes(2.5 * 1024 * 1024 * 1024)).toBe("2.5 GB");
    expect(formatBytes(1024 ** 4)).toBe("1.0 TB");
  });
});

describe("getLocalDriveLabel", () => {
  it("extracts uppercase drive letters from Windows paths", () => {
    expect(getLocalDriveLabel("D:\\Lightroom\\Catalogs")).toBe("Local D:");
    expect(getLocalDriveLabel("e:/Photos/Lightroom")).toBe("Local E:");
    expect(getLocalDriveLabel("C:")).toBe("Local C:");
  });

  it("falls back to Local: for UNC or empty paths", () => {
    expect(getLocalDriveLabel("\\\\server\\share\\catalogs")).toBe("Local:");
    expect(getLocalDriveLabel("")).toBe("Local:");
    expect(getLocalDriveLabel(undefined)).toBe("Local:");
  });
});
