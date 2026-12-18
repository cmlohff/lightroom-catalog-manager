import React, { useState } from "react";
import { Search, FolderOpen, HardDrive, ShieldCheck, Database } from "lucide-react";
import { CatalogInfo } from "../types";
import { CatalogCard } from "./CatalogCard";

interface CatalogGridProps {
  catalogs: CatalogInfo[];
  scanning: boolean;
  lightroomRunning: boolean;
  nasReachable: boolean;
  scanRoot: string;
  onSnapshot: (catalog: CatalogInfo) => void;
  onRestore: (catalog: CatalogInfo) => void;
  onViewBackups: (catalog: CatalogInfo) => void;
  onCheckout: (catalog: CatalogInfo) => void;
  onCheckin: (catalog: CatalogInfo) => void;
  onPullCheckin: (catalog: CatalogInfo) => void;
  onForceRelease: (catalog: CatalogInfo) => void;
  onOpenSettings: () => void;
}

export const CatalogGrid: React.FC<CatalogGridProps> = ({
  catalogs,
  scanning,
  lightroomRunning,
  nasReachable,
  scanRoot,
  onSnapshot,
  onRestore,
  onViewBackups,
  onCheckout,
  onCheckin,
  onPullCheckin,
  onForceRelease,
  onOpenSettings,
}) => {
  const [searchTerm, setSearchTerm] = useState("");

  const formatBytes = (bytes: number) => {
    if (bytes === 0) return "0 B";
    const k = 1024;
    const sizes = ["B", "KB", "MB", "GB", "TB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
  };

  const filteredCatalogs = catalogs.filter((c) =>
    c.catalog_name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    c.catalog_dir.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const totalDbBytes = catalogs.reduce(
    (acc, c) => acc + c.lrcat_size_bytes + c.lrcat_data_size_bytes,
    0
  );
  const totalPreviewSaved = catalogs.reduce(
    (acc, c) => acc + c.preview_size_bytes,
    0
  );

  return (
    <div className="space-y-6">
      {/* Top Banner & Stats Summary */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="p-4 rounded-xl bg-surface-card border border-surface-border flex items-center space-x-3.5 shadow-sm">
          <div className="p-3 rounded-lg bg-brand-emerald/10 text-brand-emerald border border-brand-emerald/20">
            <Database className="w-5 h-5" />
          </div>
          <div>
            <span className="text-xs text-gray-400 block font-medium">Catalogs Monitored</span>
            <span className="text-xl font-bold font-mono text-white">
              {catalogs.length} <span className="text-xs font-normal text-gray-400">in {scanRoot}</span>
            </span>
          </div>
        </div>

        <div className="p-4 rounded-xl bg-surface-card border border-surface-border flex items-center space-x-3.5 shadow-sm">
          <div className="p-3 rounded-lg bg-brand-blue/10 text-brand-blue border border-brand-blue/20">
            <HardDrive className="w-5 h-5" />
          </div>
          <div>
            <span className="text-xs text-gray-400 block font-medium">Core Database Footprint</span>
            <span className="text-xl font-bold font-mono text-white">
              {formatBytes(totalDbBytes)}
            </span>
          </div>
        </div>

        <div className="p-4 rounded-xl bg-surface-card border border-surface-border flex items-center space-x-3.5 shadow-sm">
          <div className="p-3 rounded-lg bg-brand-amber/10 text-brand-amber border border-brand-amber/20">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <span className="text-xs text-gray-400 block font-medium">Preview Cache Bandwidth Saved</span>
            <span className="text-xl font-bold font-mono text-brand-emerald">
              {formatBytes(totalPreviewSaved)}
            </span>
          </div>
        </div>
      </div>

      {/* Search and Filter Bar */}
      <div className="flex items-center justify-between gap-4">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search catalogs by name or path..."
            className="w-full pl-10 pr-4 py-2 rounded-lg bg-surface-card border border-surface-border text-sm text-white placeholder-gray-500 focus:outline-none focus:border-brand-blue transition-colors"
          />
        </div>

        <div className="text-xs text-gray-400">
          Showing <strong className="text-white font-mono">{filteredCatalogs.length}</strong> of{" "}
          <span className="font-mono">{catalogs.length}</span> catalogs
        </div>
      </div>

      {/* Catalog Cards Grid */}
      {scanning ? (
        <div className="h-64 flex flex-col items-center justify-center space-y-3 text-gray-400">
          <div className="w-8 h-8 border-2 border-brand-blue border-t-transparent rounded-full animate-spin" />
          <p className="text-sm">Scanning directory for Lightroom Classic catalogs...</p>
        </div>
      ) : filteredCatalogs.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-5">
          {filteredCatalogs.map((catalog) => (
            <CatalogCard
              key={catalog.lrcat_file_path}
              catalog={catalog}
              disabled={lightroomRunning}
              nasReachable={nasReachable}
              onSnapshot={onSnapshot}
              onRestore={onRestore}
              onViewBackups={onViewBackups}
              onCheckout={onCheckout}
              onCheckin={onCheckin}
              onPullCheckin={onPullCheckin}
              onForceRelease={onForceRelease}
            />
          ))}
        </div>
      ) : (
        <div className="p-12 text-center rounded-xl bg-surface-card border border-surface-border space-y-3">
          <FolderOpen className="w-12 h-12 text-gray-500 mx-auto" />
          <h3 className="text-base font-semibold text-white">No Lightroom Catalogs Found</h3>
          <p className="text-sm text-gray-400 max-w-md mx-auto">
            No catalogs matching <code className="text-brand-blue font-mono">*.lrcat</code> were discovered under{" "}
            <code className="text-gray-300 font-mono">{scanRoot}</code>.
          </p>
          <div className="pt-2">
            <button
              onClick={onOpenSettings}
              className="px-4 py-2 rounded-lg bg-brand-blue hover:bg-brand-blue/90 text-white text-xs font-semibold transition-colors"
            >
              Configure Custom Scan Directory
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
