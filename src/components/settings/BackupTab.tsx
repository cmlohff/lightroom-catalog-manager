import { Layers, Sliders } from "lucide-react";
import type React from "react";
import { cn } from "@/lib/utils";
import type { AppSettings } from "../../types";
import { Badge } from "../ui/badge";
import { Checkbox } from "../ui/checkbox";
import { Label } from "../ui/label";
import { Slider } from "../ui/slider";

interface BackupTabProps {
  settings: AppSettings;
  onChange: (updater: (prev: AppSettings) => AppSettings) => void;
}

export const BackupTab: React.FC<BackupTabProps> = ({ settings, onChange }) => (
  <div className="space-y-5">
    <div className="space-y-2.5 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-4">
      <div className="flex items-center justify-between gap-2">
        <Label className="text-xs font-semibold text-foreground">
          <Sliders className="size-3.5 text-warning-foreground" strokeWidth={1.75} />
          Retention Policy: Keep Latest Copies per Catalog
        </Label>
        <Badge variant="secondary" className="border border-border font-mono tabular-nums">
          {settings.retention_count} backups
        </Badge>
      </div>
      <Slider
        min={1}
        max={10}
        step={1}
        value={[settings.retention_count]}
        onValueChange={([val]) => onChange((prev) => ({ ...prev, retention_count: val ?? 3 }))}
      />
      <div className="flex justify-between font-mono text-[10px] text-muted-foreground tabular-nums">
        <span>1</span>
        <span>3 (Default)</span>
        <span>10</span>
      </div>
    </div>

    <div className="space-y-3 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-4">
      <div className="flex items-center justify-between gap-2">
        <Label className="text-xs font-semibold text-foreground">
          Zstandard Multi-threaded Compression
        </Label>
        <Badge variant="info" className="font-mono tabular-nums">
          Level {settings.zstd_compression_level}
        </Badge>
      </div>

      <div className="grid grid-cols-3 gap-2">
        {[
          { level: 1, title: "Fastest", sub: "Level 1" },
          { level: 3, title: "Balanced", sub: "Level 3 (Default)" },
          { level: 9, title: "Maximum", sub: "Level 9" },
        ].map((opt) => {
          const active = settings.zstd_compression_level === opt.level;
          return (
            <button
              key={opt.level}
              type="button"
              onClick={() => onChange((prev) => ({ ...prev, zstd_compression_level: opt.level }))}
              className={cn(
                "rounded-[var(--ui-radius-btn)] border px-2 py-2 text-center transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                active
                  ? "border-accent bg-card text-foreground ring-1 ring-accent"
                  : "border-border bg-card/50 text-muted-foreground hover:text-foreground",
              )}
            >
              <div className="text-[11px] font-semibold">{opt.title}</div>
              <div className="font-mono text-[10px] text-muted-foreground tabular-nums">
                {opt.sub}
              </div>
            </button>
          );
        })}
      </div>

      <Slider
        min={1}
        max={9}
        step={1}
        value={[settings.zstd_compression_level]}
        onValueChange={([val]) =>
          onChange((prev) => ({ ...prev, zstd_compression_level: val ?? 3 }))
        }
      />
      <p className="text-[11px] text-muted-foreground">
        Compression runs across all CPU cores using native Zstandard multithreading (
        <code className="font-mono text-foreground">zstdmt</code>).
      </p>
    </div>

    <div className="flex items-start gap-3 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3.5">
      <Checkbox
        id="autoPrune"
        checked={settings.auto_prune_after_snapshot}
        onCheckedChange={(checked) =>
          onChange((prev) => ({ ...prev, auto_prune_after_snapshot: checked === true }))
        }
        className="mt-0.5"
      />
      <div className="space-y-0.5">
        <Label htmlFor="autoPrune" className="cursor-pointer text-xs font-semibold text-foreground">
          Automatically prune expired backups after each snapshot
        </Label>
        <p className="text-[11px] text-muted-foreground tabular-nums">
          Local and NAS backups exceeding your retention limit ({settings.retention_count}) are
          cleaned up automatically.
        </p>
      </div>
    </div>
  </div>
);

interface PresetsSettingsTabProps {
  settings: AppSettings;
  onChange: (updater: (prev: AppSettings) => AppSettings) => void;
}

export const PresetsSettingsTab: React.FC<PresetsSettingsTabProps> = ({ settings, onChange }) => (
  <div className="space-y-4">
    <div className="space-y-3 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-4">
      <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
        <Layers className="size-3.5 text-info-foreground" strokeWidth={1.75} />
        <span>Sync Scope &amp; Safety</span>
      </div>

      <div className="flex items-start gap-3">
        <Checkbox
          id="backupMachinePrefs"
          checked={settings.backup_machine_preferences}
          onCheckedChange={(checked) =>
            onChange((prev) => ({ ...prev, backup_machine_preferences: checked === true }))
          }
          className="mt-0.5"
        />
        <div className="space-y-0.5">
          <Label
            htmlFor="backupMachinePrefs"
            className="cursor-pointer text-xs font-medium text-foreground"
          >
            Back up per-machine Lightroom preferences
          </Label>
          <p className="text-[11px] text-muted-foreground">
            Saves <code className="font-mono text-foreground">Lightroom\Preferences\</code> per PC
            on NAS for disaster recovery only (never synced across machines).
          </p>
        </div>
      </div>

      <div className="flex items-start gap-3 border-t border-border/60 pt-3">
        <Checkbox
          id="includeModules"
          checked={settings.sync_presets_include_modules}
          onCheckedChange={(checked) =>
            onChange((prev) => ({ ...prev, sync_presets_include_modules: checked === true }))
          }
          className="mt-0.5"
        />
        <div className="space-y-0.5">
          <Label
            htmlFor="includeModules"
            className="cursor-pointer text-xs font-medium text-foreground"
          >
            Include third-party plugins (<code className="font-mono">Lightroom\Modules\</code>)
          </Label>
          <p className="text-[11px] text-muted-foreground">
            Opt-in sync for Lightroom plugins. Keep off if plugins are machine-specific or licensed
            per computer.
          </p>
        </div>
      </div>
    </div>

    <div className="space-y-2.5 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-4">
      <div className="flex items-center justify-between gap-2">
        <Label className="text-xs font-semibold text-foreground">
          Preset Archive Retention (NAS &amp; Local Rollbacks)
        </Label>
        <Badge variant="secondary" className="border border-border font-mono tabular-nums">
          {settings.presets_retention_count} copies
        </Badge>
      </div>
      <Slider
        min={1}
        max={15}
        step={1}
        value={[settings.presets_retention_count]}
        onValueChange={([val]) =>
          onChange((prev) => ({ ...prev, presets_retention_count: val ?? 5 }))
        }
      />
      <div className="flex justify-between font-mono text-[10px] text-muted-foreground tabular-nums">
        <span>1</span>
        <span>5 (Default)</span>
        <span>15</span>
      </div>
    </div>
  </div>
);
