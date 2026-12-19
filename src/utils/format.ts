export function formatBytes(bytes: number, decimals = 1): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1);
  if (i === 0) return `${Math.round(bytes)} B`;
  return `${(bytes / Math.pow(k, i)).toFixed(decimals)} ${sizes[i]}`;
}

export function splitBytesForKpi(bytes: number): {
  value: number;
  suffix: string;
  maximumFractionDigits: number;
} {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return { value: 0, suffix: " B", maximumFractionDigits: 0 };
  }
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1);
  if (i === 0) {
    return { value: Math.round(bytes), suffix: " B", maximumFractionDigits: 0 };
  }
  const val = bytes / Math.pow(k, i);
  const decimals = i >= 3 ? 2 : 1;
  return {
    value: Number(val.toFixed(decimals)),
    suffix: ` ${sizes[i]}`,
    maximumFractionDigits: decimals,
  };
}

export function getLocalDriveLabel(scanRoot?: string): string {
  if (!scanRoot) return "Local:";
  const trimmed = scanRoot.trim();
  const match = /^([a-zA-Z]):(?:\\|\/|$)/.exec(trimmed);
  if (match) {
    return `Local ${match[1].toUpperCase()}:`;
  }
  return "Local:";
}
