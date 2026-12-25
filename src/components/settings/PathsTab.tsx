import { Folder, FolderOpen, Monitor, Server } from "lucide-react";
import type React from "react";
import type { AppSettings } from "../../types";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";

interface PathsTabProps {
  settings: AppSettings;
  onChange: (updater: (prev: AppSettings) => AppSettings) => void;
  onBrowseFolder: (field: "scan_root" | "nas_target_path", title: string) => void;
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
  </div>
);
