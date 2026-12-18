import { invoke, Channel } from "@tauri-apps/api/core";
import {
  AppSettings,
  BackupFileMeta,
  CatalogInfo,
  CheckinConflictReport,
  CheckinReport,
  CheckinRequest,
  CheckoutReport,
  CheckoutRequest,
  EnvironmentStatus,
  PrepareTravelBundleReport,
  PrepareTravelBundleRequest,
  ProgressEvent,
  PruneReport,
  PullCheckinReport,
  PullCheckinRequest,
  PushBackupToNasRequest,
  ReplicationReport,
  RestoreReport,
  RestoreRequest,
  RetentionReport,
  SnapshotReport,
  SnapshotRequest,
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

  cancelOperation: async (operationId: string): Promise<boolean> => {
    return await invoke("cancel_operation", { operationId });
  },

  getLogsDir: async (): Promise<string> => {
    return await invoke("get_logs_dir");
  },

  openLogsFolder: async (): Promise<void> => {
    return await invoke("open_logs_folder");
  },

  getRecentLogs: async (maxLines = 150): Promise<string[]> => {
    return await invoke("get_recent_logs", { maxLines });
  },

  pushBackupToNas: async (
    request: PushBackupToNasRequest,
    onProgress: (event: ProgressEvent) => void
  ): Promise<ReplicationReport> => {
    const channel = new Channel<ProgressEvent>();
    channel.onmessage = onProgress;
    return await invoke("push_backup_to_nas", {
      request,
      onProgress: channel,
    });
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

  prepareTravelBundle: async (
    request: PrepareTravelBundleRequest,
    onProgress: (event: ProgressEvent) => void
  ): Promise<PrepareTravelBundleReport> => {
    const channel = new Channel<ProgressEvent>();
    channel.onmessage = onProgress;
    return await invoke("prepare_travel_bundle", {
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

  checkoutCatalog: async (
    request: CheckoutRequest,
    onProgress: (event: ProgressEvent) => void
  ): Promise<CheckoutReport> => {
    const channel = new Channel<ProgressEvent>();
    channel.onmessage = onProgress;
    return await invoke("checkout_catalog", {
      request,
      onProgress: channel,
    });
  },

  checkCheckinConflicts: async (catalogName: string): Promise<CheckinConflictReport> => {
    return await invoke("check_checkin_conflicts", { catalogName });
  },

  checkinCatalog: async (
    request: CheckinRequest,
    onProgress: (event: ProgressEvent) => void
  ): Promise<CheckinReport> => {
    const channel = new Channel<ProgressEvent>();
    channel.onmessage = onProgress;
    return await invoke("checkin_catalog", {
      request,
      onProgress: channel,
    });
  },

  pullCheckin: async (
    request: PullCheckinRequest,
    onProgress: (event: ProgressEvent) => void
  ): Promise<PullCheckinReport> => {
    const channel = new Channel<ProgressEvent>();
    channel.onmessage = onProgress;
    return await invoke("pull_checkin", {
      request,
      onProgress: channel,
    });
  },

  forceReleaseLease: async (catalogName: string): Promise<void> => {
    return await invoke("force_release_lease", { catalogName });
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
