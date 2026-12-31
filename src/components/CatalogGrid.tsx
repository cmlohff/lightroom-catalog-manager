import { FolderOpen, Loader2, Search, Settings } from "lucide-react";
import type React from "react";
import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import type { CatalogInfo } from "../types";
import { splitBytesForKpi } from "../utils/format";
import { CatalogCard } from "./catalog/CatalogCard";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Card, CardContent } from "./ui/card";
import { Input } from "./ui/input";
import { KpiCard } from "./ui/kpi-card";

interface CatalogGridProps {
  catalogs: CatalogInfo[];
  scanning: boolean;
  lightroomRunning: boolean;
  nasReachable: boolean;
  scanRoot: string;
  nasTargetPath?: string;
  hasPhotoRootsConfigured?: boolean;
  onSnapshot: (catalog: CatalogInfo) => void;
  onRestore: (catalog: CatalogInfo) => void;
  onViewBackups: (catalog: CatalogInfo) => void;
  onCheckout: (catalog: CatalogInfo) => void;
  onCheckin: (catalog: CatalogInfo) => void;
  onPullCheckin: (catalog: CatalogInfo) => void;
  onForceRelease: (catalog: CatalogInfo) => void;
  onTravelMedia?: (catalog: CatalogInfo) => void;
  onOpenSettings: () => void;
}

type StatusFilter = "all" | "checked-out" | "pending-sync" | "nas-only";

export const CatalogGrid: React.FC<CatalogGridProps> = ({
  catalogs,
  scanning,
  lightroomRunning,
  nasReachable,
  scanRoot,
  nasTargetPath,
  hasPhotoRootsConfigured = false,
  onSnapshot,
  onRestore,
  onViewBackups,
  onCheckout,
  onCheckin,
  onPullCheckin,
  onForceRelease,
  onTravelMedia,
  onOpenSettings,
}) => {
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");

  const counts = useMemo(() => {
    let checkedOut = 0;
    let pendingSync = 0;
    let nasOnly = 0;
    for (const c of catalogs) {
      if (
        c.checkout_status.state === "CheckedOutHere" ||
        c.checkout_status.state === "CheckedOutElsewhere"
      ) {
        checkedOut += 1;
      }
      if (c.pending_nas_push_count > 0 || c.checkout_status.state === "CheckinPendingPull") {
        pendingSync += 1;
      }
      if (c.is_nas_only) {
        nasOnly += 1;
      }
    }
    return { all: catalogs.length, checkedOut, pendingSync, nasOnly };
  }, [catalogs]);

  const filteredCatalogs = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    return catalogs.filter((c) => {
      const matchesQuery =
        query.length === 0 ||
        c.catalog_name.toLowerCase().includes(query) ||
        c.catalog_dir.toLowerCase().includes(query);
      if (!matchesQuery) return false;
      if (statusFilter === "checked-out") {
        return (
          c.checkout_status.state === "CheckedOutHere" ||
          c.checkout_status.state === "CheckedOutElsewhere"
        );
      }
      if (statusFilter === "pending-sync") {
        return c.pending_nas_push_count > 0 || c.checkout_status.state === "CheckinPendingPull";
      }
      if (statusFilter === "nas-only") {
        return c.is_nas_only;
      }
      return true;
    });
  }, [catalogs, searchTerm, statusFilter]);

  const totalDbBytes = catalogs.reduce(
    (acc, c) => acc + c.lrcat_size_bytes + c.lrcat_data_size_bytes,
    0,
  );
  const totalPreviewSaved = catalogs.reduce((acc, c) => acc + c.preview_size_bytes, 0);

  const dbKpi = splitBytesForKpi(totalDbBytes);
  const previewKpi = splitBytesForKpi(totalPreviewSaved);
  const hasScanRoot = scanRoot.trim().length > 0;
  const isFiltering = searchTerm.trim().length > 0 || statusFilter !== "all";

  const filterOptions: Array<{ key: StatusFilter; label: string; count: number }> = [
    { key: "all", label: "All", count: counts.all },
    { key: "checked-out", label: "Checked Out", count: counts.checkedOut },
    { key: "pending-sync", label: "Pending NAS Sync", count: counts.pendingSync },
    { key: "nas-only", label: "NAS Only", count: counts.nasOnly },
  ];

  return (
    <div className="space-y-5">
      {/* Top KPI Row */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <KpiCard
          label="Catalogs Monitored"
          value={catalogs.length}
          format={{ maximumFractionDigits: 0 }}
          delta={counts.checkedOut > 0 ? `${counts.checkedOut} checked out` : undefined}
          deltaTone={counts.checkedOut > 0 ? "neutral" : undefined}
          caption={hasScanRoot ? scanRoot : "No scan folder configured"}
        />

        <KpiCard
          label="Core DB Footprint"
          value={dbKpi.value}
          suffix={dbKpi.suffix}
          format={{
            minimumFractionDigits: dbKpi.maximumFractionDigits > 0 ? 1 : 0,
            maximumFractionDigits: dbKpi.maximumFractionDigits,
          }}
          caption=".lrcat SQLite database + .lrcat-data mask store"
        />

        <KpiCard
          label="Preview Cache Saved"
          value={previewKpi.value}
          suffix={previewKpi.suffix}
          format={{
            minimumFractionDigits: previewKpi.maximumFractionDigits > 0 ? 1 : 0,
            maximumFractionDigits: previewKpi.maximumFractionDigits,
          }}
          delta={totalPreviewSaved > 0 ? "Excluded" : undefined}
          deltaTone={totalPreviewSaved > 0 ? "positive" : undefined}
          caption="Disposable .lrdata previews skipped during backup"
        />
      </div>

      {/* Search & Status Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-1 flex-wrap items-center gap-2.5">
          <div className="relative w-full max-w-sm">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              strokeWidth={1.75}
            />
            <Input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search catalogs by name or path..."
              className="h-8 bg-card pl-8 text-xs shadow-none"
            />
          </div>

          <fieldset
            className="flex flex-wrap items-center gap-1.5 border-0 p-0 m-0"
            aria-label="Filter catalogs"
          >
            {filterOptions.map((opt) => {
              const active = statusFilter === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setStatusFilter(opt.key)}
                  className={cn(
                    "inline-flex h-8 items-center gap-1.5 rounded-[var(--ui-radius-btn)] border px-2.5 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    active
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  <span>{opt.label}</span>
                  <span
                    className={cn(
                      "rounded-full px-1.5 py-0 font-mono text-[10px] tabular-nums",
                      active
                        ? "bg-primary-foreground/15 text-primary-foreground"
                        : "bg-muted text-muted-foreground",
                    )}
                  >
                    {opt.count}
                  </span>
                </button>
              );
            })}
          </fieldset>
        </div>

        <div className="flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
          <span>
            Showing{" "}
            <strong className="font-mono font-medium text-foreground">
              {filteredCatalogs.length}
            </strong>{" "}
            of <span className="font-mono">{catalogs.length}</span>
          </span>
          {isFiltering && (
            <Button
              variant="ghost"
              size="xs"
              onClick={() => {
                setSearchTerm("");
                setStatusFilter("all");
              }}
              className="text-muted-foreground hover:text-foreground"
            >
              Clear
            </Button>
          )}
        </div>
      </div>

      {/* Catalog Grid / Scanning / Empty States */}
      {scanning ? (
        <Card className="py-16">
          <CardContent className="flex flex-col items-center justify-center gap-3 text-muted-foreground">
            <Loader2 className="size-6 animate-spin text-foreground" strokeWidth={1.75} />
            <p className="text-sm">Scanning directory for Lightroom Classic catalogs...</p>
          </CardContent>
        </Card>
      ) : filteredCatalogs.length > 0 ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
          {filteredCatalogs.map((catalog) => (
            <CatalogCard
              key={catalog.lrcat_file_path}
              catalog={catalog}
              disabled={lightroomRunning}
              nasReachable={nasReachable}
              nasTargetPath={nasTargetPath}
              hasPhotoRootsConfigured={hasPhotoRootsConfigured}
              onSnapshot={onSnapshot}
              onRestore={onRestore}
              onViewBackups={onViewBackups}
              onCheckout={onCheckout}
              onCheckin={onCheckin}
              onPullCheckin={onPullCheckin}
              onForceRelease={onForceRelease}
              onTravelMedia={onTravelMedia}
            />
          ))}
        </div>
      ) : (
        <Card className="mx-auto max-w-xl py-12">
          <CardContent className="flex flex-col items-center space-y-3 text-center">
            <div className="flex size-12 items-center justify-center rounded-[var(--ui-radius-card)] border border-border bg-muted text-muted-foreground">
              <FolderOpen className="size-6" strokeWidth={1.75} />
            </div>
            <div className="space-y-1.5">
              <h3 className="text-base font-semibold tracking-tight text-foreground">
                {isFiltering
                  ? "No Matching Catalogs"
                  : hasScanRoot
                    ? "No Lightroom Catalogs Found"
                    : "Welcome to Lightroom Catalog Manager"}
              </h3>
              <p className="mx-auto max-w-md text-sm text-muted-foreground">
                {isFiltering ? (
                  <>No catalogs match your current search or filter selection.</>
                ) : hasScanRoot ? (
                  <>
                    No catalogs matching{" "}
                    <Badge variant="secondary" className="font-mono text-[11px]">
                      *.lrcat
                    </Badge>{" "}
                    were discovered under{" "}
                    <code className="font-mono text-xs text-foreground">{scanRoot}</code>. Pick your
                    local Lightroom folder or configure a NAS target in Settings.
                  </>
                ) : (
                  <>
                    Select your local Lightroom catalog directory and optional NAS backup path in
                    Settings to monitor catalogs, create verified snapshots, or check out a catalog
                    from your NAS.
                  </>
                )}
              </p>
            </div>
            <div className="pt-2">
              {isFiltering ? (
                <Button
                  variant="outline"
                  className="h-9"
                  onClick={() => {
                    setSearchTerm("");
                    setStatusFilter("all");
                  }}
                >
                  Clear Filters
                </Button>
              ) : (
                <Button className="h-9" onClick={onOpenSettings}>
                  <Settings className="size-4" strokeWidth={1.75} />
                  Open Settings &amp; Configure Paths
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
};
