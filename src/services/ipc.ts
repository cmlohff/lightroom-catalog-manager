import { invoke, Channel } from "@tauri-apps/api/core";
import {
  AppSettings,
  CatalogInfo,
  EnvironmentStatus,
  ProgressEvent,
  PruneReport,
  RestoreReport,
  RestoreRequest,
  RetentionReport,
  SnapshotReport,
  SnapshotRequest,
  BackupFileMeta,
} from "../types";

export const api = {
  scanCatalogs: async (customRoot?: string): Promise<CatalogInfo[]> => {
    return await invoke("scan_catalogs", { customRoot });
  },

  checkEnvironment: async (customNasPath?: string): Promise<EnvironmentStatus> => {
    return await invoke("check_environment", { customNasPath });
  },

  getSettings: async (): Promise<AppSettings> => {
    return await invoke("get_settings");
  },

  updateSettings: async (settings: AppSettings): Promise<void> => {
    return await invoke("update_settings", { settings });
  },

  createSnapshot: async (
    request: SnapshotRequest,
    onProgress: (event: ProgressEvent) => void
  ): Promise<SnapshotReport> => {
    const channel = new Channel<ProgressEvent>();
    channel.onmessage = onProgress;
    return await invoke("create_snapshot", {
      request,
      onProgress: channel,
    });
  },

  restoreSnapshot: async (
    request: RestoreRequest,
    onProgress: (event: ProgressEvent) => void
  ): Promise<RestoreReport> => {
    const channel = new Channel<ProgressEvent>();
    channel.onmessage = onProgress;
    return await invoke("restore_snapshot", {
      request,
      onProgress: channel,
    });
  },

  getCatalogBackups: async (
    catalogDir: string,
    catalogName: string
  ): Promise<BackupFileMeta[]> => {
    return await invoke("get_catalog_backups", { catalogDir, catalogName });
  },

  evaluateRetention: async (
    catalogDir: string,
    catalogName: string,
    maxCopies: number
  ): Promise<RetentionReport> => {
    return await invoke("evaluate_retention", {
      catalogDir,
      catalogName,
      maxCopies,
    });
  },

  pruneBackups: async (backupFilePaths: string[]): Promise<PruneReport> => {
    return await invoke("prune_backups", { backupFilePaths });
  },

  getQuarantinedFiles: async (catalogDir: string): Promise<string[]> => {
    return await invoke("get_quarantined_files", { catalogDir });
  },

  deleteQuarantine: async (quarantineFilePaths: string[]): Promise<PruneReport> => {
    return await invoke("delete_quarantine", { quarantineFilePaths });
  },
};
