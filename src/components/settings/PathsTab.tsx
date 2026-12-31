import { Folder, FolderOpen, HardDrive, Monitor, Server, Zap } from "lucide-react";
import type React from "react";
import type { AppSettings } from "../../types";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Separator } from "../ui/separator";
import { Slider } from "../ui/slider";

export type SettingsFolderField =
  "scan_root" | "nas_target_path" | "nas_photo_root" | "travel_ssd_photo_root";

interface PathsTabProps {
  settings: AppSettings;
  onChange: (updater: (prev: AppSettings) => AppSettings) => void;
  onBrowseFolder: (field: SettingsFolderField, title: string) => void;
}

export const PathsTab: React.FC<PathsTabProps> = ({ settings, onChange, onBrowseFolder }) => (
  <div className="space-y-4">
    <div className="space-y-1.5">
      <Label htmlFor="machineName" className="text-xs font-semibold text-foreground">
        <Monitor className="size-3.5 text-info-foreground" strokeWidth={1.75} />
        Machine Name (Multi-PC Check-Out Identity)
      </Label>
      <Input
        id="machineName"
        type="text"
        value={settings.machine_name}
        onChange={(e) => onChange((prev) => ({ ...prev, machine_name: e.target.value }))}
        className="h-8 bg-card text-xs"
        placeholder="e.g. Studio-Desktop or Travel-Laptop"
      />
      <p className="font-mono text-[11px] text-muted-foreground">
        Machine ID: {settings.machine_id}
      </p>
    </div>

    <div className="space-y-1.5">
      <Label htmlFor="scanRoot" className="text-xs font-semibold text-foreground">
        <Folder className="size-3.5 text-info-foreground" strokeWidth={1.75} />
        Default Catalog Directory (Local Scan Root)
      </Label>
      <div className="flex items-center gap-2">
        <Input
          id="scanRoot"
          type="text"
          value={settings.scan_root}
          onChange={(e) => onChange((prev) => ({ ...prev, scan_root: e.target.value }))}
          className="h-8 flex-1 bg-card font-mono text-xs"
          placeholder="e.g. C:\Users\You\Pictures\Lightroom"
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 shrink-0 text-xs"
          onClick={() => onBrowseFolder("scan_root", "Select Lightroom Catalog Folder")}
        >
          <FolderOpen className="size-4" strokeWidth={1.75} />
          Browse...
        </Button>
      </div>
      <p className="text-[11px] text-muted-foreground">
        Root folder scanned for active catalog folders containing{" "}
        <code className="font-mono text-foreground">*.lrcat</code>.
      </p>
    </div>

    <div className="space-y-1.5">
      <Label htmlFor="nasTargetPath" className="text-xs font-semibold text-foreground">
        <Server className="size-3.5 text-positive-foreground" strokeWidth={1.75} />
        NAS Backup Target Path (SMB Mapped Drive or UNC Share)
      </Label>
      <div className="flex items-center gap-2">
        <Input
          id="nasTargetPath"
          type="text"
          value={settings.nas_target_path}
          onChange={(e) => onChange((prev) => ({ ...prev, nas_target_path: e.target.value }))}
          className="h-8 flex-1 bg-card font-mono text-xs"
          placeholder="e.g. \\server\share\lightroom-backups"
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 shrink-0 text-xs"
          onClick={() => onBrowseFolder("nas_target_path", "Select NAS Backup Target Folder")}
        >
          <FolderOpen className="size-4" strokeWidth={1.75} />
          Browse...
        </Button>
      </div>
      <p className="text-[11px] text-muted-foreground">
        Supports mapped drive letters or direct UNC paths (
        <code className="font-mono text-foreground">\\server\share\...</code>).
      </p>
    </div>

    <Separator />

    <div className="space-y-3">
      <div>
        <h3 className="text-xs font-semibold text-foreground">
          Travel RAW Sync &amp; Root Path Mapping{" "}
          <span className="font-normal text-muted-foreground">(Optional)</span>
        </h3>
        <p className="mt-0.5 text-[11px] text-muted-foreground">
          Configure your NAS and Travel SSD photo roots to automatically stage selected RAW folders
          and remap Lightroom catalog paths on check-out and check-in.
        </p>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="nasPhotoRoot" className="text-xs font-semibold text-foreground">
          <Server className="size-3.5 text-info-foreground" strokeWidth={1.75} />
          NAS Photo Root
        </Label>
        <div className="flex items-center gap-2">
          <Input
            id="nasPhotoRoot"
            type="text"
            value={settings.nas_photo_root ?? ""}
            onChange={(e) => onChange((prev) => ({ ...prev, nas_photo_root: e.target.value }))}
            className="h-8 flex-1 bg-card font-mono text-xs"
            placeholder="e.g. Z:\Photos or \\server\share\Photos"
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 shrink-0 text-xs"
            onClick={() => onBrowseFolder("nas_photo_root", "Select NAS Photo Root Folder")}
          >
            <FolderOpen className="size-4" strokeWidth={1.75} />
            Browse...
          </Button>
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="travelSsdPhotoRoot" className="text-xs font-semibold text-foreground">
          <HardDrive className="size-3.5 text-positive-foreground" strokeWidth={1.75} />
          Default Travel SSD Photo Root
        </Label>
        <div className="flex items-center gap-2">
          <Input
            id="travelSsdPhotoRoot"
            type="text"
            value={settings.travel_ssd_photo_root ?? ""}
            onChange={(e) =>
              onChange((prev) => ({ ...prev, travel_ssd_photo_root: e.target.value }))
            }
            className="h-8 flex-1 bg-card font-mono text-xs"
            placeholder="e.g. D:\Photos"
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 shrink-0 text-xs"
            onClick={() =>
              onBrowseFolder("travel_ssd_photo_root", "Select Default Travel SSD Photo Root")
            }
          >
            <FolderOpen className="size-4" strokeWidth={1.75} />
            Browse...
          </Button>
        </div>
        <p className="text-[11px] text-muted-foreground">
          Can be overridden per trip inside Checkout, Check-In, and Travel RAWs modals if your SSD
          mounts to a different drive letter.
        </p>
      </div>

      <div className="space-y-2 pt-1">
        <div className="flex items-center justify-between">
          <Label htmlFor="mediaTransferWorkers" className="text-xs font-semibold text-foreground">
            <Zap className="size-3.5 text-warning-foreground" strokeWidth={1.75} />
            Parallel RAW Transfer Streams
          </Label>
          <span className="font-mono text-xs font-semibold text-foreground tabular-nums">
            {settings.media_transfer_workers ?? 4} streams
          </span>
        </div>
        <Slider
          id="mediaTransferWorkers"
          min={1}
          max={8}
          step={1}
          value={[settings.media_transfer_workers ?? 4]}
          onValueChange={([val]) =>
            onChange((prev) => ({ ...prev, media_transfer_workers: val ?? 4 }))
          }
        />
        <p className="text-[11px] text-muted-foreground">
          4 streams is optimal for most 1GbE/2.5GbE NAS shares. Lower to 2 for older spinning HDDs,
          or raise to 6–8 for 10GbE / NVMe links.
        </p>
      </div>
    </div>
  </div>
);
