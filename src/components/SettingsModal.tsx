import { open } from "@tauri-apps/plugin-dialog";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  FileText,
  Folder,
  FolderOpen,
  Layers,
  Monitor,
  Moon,
  Palette,
  RefreshCw,
  RotateCcw,
  Save,
  Server,
  Settings,
  Sliders,
  Sun,
} from "lucide-react";
import type React from "react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { formatIpcError } from "../lib/errors";
import { api } from "../services/ipc";
import type { AppSettings, ThemeMode, ThemePreset } from "../types";
import { Alert, AlertDescription } from "./ui/alert";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Slider } from "./ui/slider";
import { toast } from "./ui/sonner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";

interface SettingsModalProps {
  settings: AppSettings;
  onPreviewTheme?: (preset: ThemePreset, mode: ThemeMode) => void;
  onClose: () => void;
  onSave: (newSettings: AppSettings) => void;
}

interface PresetOption {
  id: ThemePreset;
  label: string;
  description: string;
  swatches: Record<ThemeMode, { bg: string; surface: string; accent: string; border: string }>;
}

const PRESET_OPTIONS: PresetOption[] = [
  {
    id: "darkroom",
    label: "Darkroom",
    description: "Deep obsidian with amber safelight accent",
    swatches: {
      dark: { bg: "#0A0A0A", surface: "#121212", accent: "#E5A032", border: "#2B2B2B" },
      light: { bg: "#FAFAFA", surface: "#F2F2F2", accent: "#8C4F00", border: "#CCCCCC" },
    },
  },
  {
    id: "charcoal",
    label: "Charcoal",
    description: "Neutral graphite with cool blue accent",
    swatches: {
      dark: { bg: "#111215", surface: "#1E2025", accent: "#60A5FA", border: "#343841" },
      light: { bg: "#F3F4F6", surface: "#FFFFFF", accent: "#2563EB", border: "#D1D5DB" },
    },
  },
  {
    id: "antigravity",
    label: "Antigravity",
    description: "Crisp carbon black with cobalt accent",
    swatches: {
      dark: { bg: "#070708", surface: "#14151A", accent: "#2F71E3", border: "#292C36" },
      light: { bg: "#F5F6F8", surface: "#FFFFFF", accent: "#2F71E3", border: "#DFE2E8" },
    },
  },
  {
    id: "neutral",
    label: "Neutral",
    description: "Classic slate neutral desktop palette",
    swatches: {
      dark: { bg: "#111317", surface: "#1A1D23", accent: "#60A5FA", border: "#2C313C" },
      light: { bg: "#F8FAFC", surface: "#FFFFFF", accent: "#2563EB", border: "#E2E8F0" },
    },
  },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings: initialSettings,
  onPreviewTheme,
  onClose,
  onSave,
}) => {
  const [settings, setSettings] = useState<AppSettings>(initialSettings);
  const [activeTab, setActiveTab] = useState("general");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showLogs, setShowLogs] = useState(false);
  const [recentLogs, setRecentLogs] = useState<string[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);

  const handleBrowseFolder = async (field: "scan_root" | "nas_target_path", title: string) => {
    try {
      const currentValue = settings[field]?.trim();
      const selected = await open({
        directory: true,
        multiple: false,
        title,
        defaultPath: currentValue || undefined,
      });
      if (typeof selected === "string" && selected.trim().length > 0) {
        setSettings((prev) => ({ ...prev, [field]: selected }));
      }
    } catch (err: unknown) {
      setError(formatIpcError(err, "Failed to open folder picker"));
    }
  };

  const handleOpenLogsFolder = async () => {
    try {
      await api.openLogsFolder();
    } catch (err: unknown) {
      setError(formatIpcError(err, "Failed to open logs folder"));
    }
  };

  const loadRecentLogs = async () => {
    setLoadingLogs(true);
    try {
      const lines = await api.getRecentLogs(120);
      setRecentLogs(lines);
    } catch (err: unknown) {
      setError(formatIpcError(err, "Failed to read logs"));
    } finally {
      setLoadingLogs(false);
    }
  };

  const handleToggleLogs = () => {
    const next = !showLogs;
    setShowLogs(next);
    if (next) {
      loadRecentLogs();
    }
  };

  const handleThemeSelect = (preset: ThemePreset, mode: ThemeMode) => {
    setSettings((prev) => ({
      ...prev,
      theme_preset: preset,
      theme_mode: mode,
      dark_mode: mode === "dark",
    }));
    onPreviewTheme?.(preset, mode);
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      await api.updateSettings(settings);
      toast.success("Settings saved");
      onSave(settings);
      onClose();
    } catch (err: unknown) {
      setError(formatIpcError(err, "Failed to save settings"));
    } finally {
      setSaving(false);
    }
  };

  const handleResetDefaults = () => {
    const next: AppSettings = {
      scan_root: "",
      nas_target_path: "",
      retention_count: 3,
      zstd_compression_level: 3,
      auto_prune_after_snapshot: true,
      dark_mode: true,
      theme_preset: "darkroom",
      theme_mode: "dark",
      machine_id: initialSettings.machine_id,
      machine_name: initialSettings.machine_name,
      sync_presets_include_modules: false,
      backup_machine_preferences: true,
      presets_retention_count: 5,
    };
    setSettings(next);
    onPreviewTheme?.(next.theme_preset, next.theme_mode);
    toast.info("Defaults restored — save to apply");
  };

  return (
    <Dialog
      open={true}
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogContent
        showCloseButton={!saving}
        onInteractOutside={(e) => {
          if (saving) e.preventDefault();
        }}
        onEscapeKeyDown={(e) => {
          if (saving) e.preventDefault();
        }}
        className="max-w-xl gap-0 overflow-hidden border-border bg-card p-0 text-card-foreground sm:max-w-xl"
      >
        {/* Header */}
        <DialogHeader className="border-b border-border px-6 py-4 pr-12">
          <div className="flex items-center gap-2.5">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-[var(--ui-radius-btn)] border border-border bg-muted text-foreground">
              <Settings className="size-5" strokeWidth={1.75} />
            </div>
            <div>
              <DialogTitle className="text-[15px] font-semibold">Application Settings</DialogTitle>
              <DialogDescription className="text-xs">
                Directories, retention policies, preset sync, and appearance
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        {/* Tabbed Form */}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="gap-0">
          <div className="border-b border-border bg-muted/50 px-6 pt-2">
            <TabsList variant="line" className="h-9 w-full justify-start gap-4 overflow-x-auto">
              <TabsTrigger value="general" className="px-1 text-xs">
                General &amp; Paths
              </TabsTrigger>
              <TabsTrigger value="backup" className="px-1 text-xs">
                Backup &amp; Retention
              </TabsTrigger>
              <TabsTrigger value="presets" className="px-1 text-xs">
                Global Presets
              </TabsTrigger>
              <TabsTrigger value="appearance" className="px-1 text-xs">
                Appearance &amp; Logs
              </TabsTrigger>
            </TabsList>
          </div>

          <div className="ui-scroll h-[380px] overflow-y-auto px-6 py-5 text-xs">
            {error && (
              <Alert variant="destructive" className="mb-4">
                <AlertTriangle className="size-4" strokeWidth={1.75} />
                <AlertDescription className="font-mono text-xs">{error}</AlertDescription>
              </Alert>
            )}

            {/* Tab 1: General & Paths */}
            <TabsContent value="general" className="mt-0 space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="machineName" className="text-xs font-semibold text-foreground">
                  <Monitor className="size-3.5 text-info-foreground" strokeWidth={1.75} />
                  Machine Name (Multi-PC Check-Out Identity)
                </Label>
                <Input
                  id="machineName"
                  type="text"
                  value={settings.machine_name}
                  onChange={(e) => setSettings({ ...settings, machine_name: e.target.value })}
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
                    onChange={(e) => setSettings({ ...settings, scan_root: e.target.value })}
                    className="h-8 flex-1 bg-card font-mono text-xs"
                    placeholder="e.g. C:\Users\You\Pictures\Lightroom"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 shrink-0 text-xs"
                    onClick={() =>
                      handleBrowseFolder("scan_root", "Select Lightroom Catalog Folder")
                    }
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
                    onChange={(e) => setSettings({ ...settings, nas_target_path: e.target.value })}
                    className="h-8 flex-1 bg-card font-mono text-xs"
                    placeholder="e.g. \\server\share\lightroom-backups"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 shrink-0 text-xs"
                    onClick={() =>
                      handleBrowseFolder("nas_target_path", "Select NAS Backup Target Folder")
                    }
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
            </TabsContent>

            {/* Tab 2: Backup & Retention */}
            <TabsContent value="backup" className="mt-0 space-y-5">
              <div className="space-y-2.5 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-4">
                <div className="flex items-center justify-between gap-2">
                  <Label className="text-xs font-semibold text-foreground">
                    <Sliders className="size-3.5 text-warning-foreground" strokeWidth={1.75} />
                    Retention Policy: Keep Latest Copies per Catalog
                  </Label>
                  <Badge
                    variant="secondary"
                    className="border border-border font-mono tabular-nums"
                  >
                    {settings.retention_count} backups
                  </Badge>
                </div>
                <Slider
                  min={1}
                  max={10}
                  step={1}
                  value={[settings.retention_count]}
                  onValueChange={([val]) => setSettings({ ...settings, retention_count: val ?? 3 })}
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
                        onClick={() =>
                          setSettings({ ...settings, zstd_compression_level: opt.level })
                        }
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
                    setSettings({ ...settings, zstd_compression_level: val ?? 3 })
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
                    setSettings({ ...settings, auto_prune_after_snapshot: checked === true })
                  }
                  className="mt-0.5"
                />
                <div className="space-y-0.5">
                  <Label
                    htmlFor="autoPrune"
                    className="cursor-pointer text-xs font-semibold text-foreground"
                  >
                    Automatically prune expired backups after each snapshot
                  </Label>
                  <p className="text-[11px] text-muted-foreground tabular-nums">
                    Local and NAS backups exceeding your retention limit ({settings.retention_count}
                    ) are cleaned up automatically.
                  </p>
                </div>
              </div>
            </TabsContent>

            {/* Tab 3: Global Presets */}
            <TabsContent value="presets" className="mt-0 space-y-4">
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
                      setSettings({ ...settings, backup_machine_preferences: checked === true })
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
                      Saves{" "}
                      <code className="font-mono text-foreground">Lightroom\Preferences\</code> per
                      PC on NAS for disaster recovery only (never synced across machines).
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-3 border-t border-border/60 pt-3">
                  <Checkbox
                    id="includeModules"
                    checked={settings.sync_presets_include_modules}
                    onCheckedChange={(checked) =>
                      setSettings({ ...settings, sync_presets_include_modules: checked === true })
                    }
                    className="mt-0.5"
                  />
                  <div className="space-y-0.5">
                    <Label
                      htmlFor="includeModules"
                      className="cursor-pointer text-xs font-medium text-foreground"
                    >
                      Include third-party plugins (
                      <code className="font-mono">Lightroom\Modules\</code>)
                    </Label>
                    <p className="text-[11px] text-muted-foreground">
                      Opt-in sync for Lightroom plugins. Keep off if plugins are machine-specific or
                      licensed per computer.
                    </p>
                  </div>
                </div>
              </div>

              <div className="space-y-2.5 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-4">
                <div className="flex items-center justify-between gap-2">
                  <Label className="text-xs font-semibold text-foreground">
                    Preset Archive Retention (NAS &amp; Local Rollbacks)
                  </Label>
                  <Badge
                    variant="secondary"
                    className="border border-border font-mono tabular-nums"
                  >
                    {settings.presets_retention_count} copies
                  </Badge>
                </div>
                <Slider
                  min={1}
                  max={15}
                  step={1}
                  value={[settings.presets_retention_count]}
                  onValueChange={([val]) =>
                    setSettings({ ...settings, presets_retention_count: val ?? 5 })
                  }
                />
                <div className="flex justify-between font-mono text-[10px] text-muted-foreground tabular-nums">
                  <span>1</span>
                  <span>5 (Default)</span>
                  <span>15</span>
                </div>
              </div>
            </TabsContent>

            {/* Tab 4: Appearance & Logs */}
            <TabsContent value="appearance" className="mt-0 space-y-4">
              {/* Theme Mode Toggle */}
              <div className="flex items-center justify-between gap-3 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3.5">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    <Palette className="size-3.5 text-info-foreground" strokeWidth={1.75} />
                    <span>Color Mode</span>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Immediately updates both the WebView and native Windows titlebar.
                  </p>
                </div>
                <div className="inline-flex rounded-[var(--ui-radius-btn)] border border-border bg-card p-0.5">
                  <button
                    type="button"
                    onClick={() => handleThemeSelect(settings.theme_preset, "dark")}
                    className={cn(
                      "inline-flex h-7 items-center gap-1.5 rounded-[calc(var(--ui-radius-btn)-2px)] px-2.5 text-xs font-medium transition-colors",
                      settings.theme_mode === "dark"
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <Moon className="size-3.5" strokeWidth={1.75} />
                    Dark
                  </button>
                  <button
                    type="button"
                    onClick={() => handleThemeSelect(settings.theme_preset, "light")}
                    className={cn(
                      "inline-flex h-7 items-center gap-1.5 rounded-[calc(var(--ui-radius-btn)-2px)] px-2.5 text-xs font-medium transition-colors",
                      settings.theme_mode === "light"
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <Sun className="size-3.5" strokeWidth={1.75} />
                    Light
                  </button>
                </div>
              </div>

              {/* Theme Preset Picker */}
              <div className="space-y-2">
                <Label className="text-xs font-semibold text-foreground">Theme Preset</Label>
                <div className="grid grid-cols-2 gap-2.5">
                  {PRESET_OPTIONS.map((preset) => {
                    const active = settings.theme_preset === preset.id;
                    const sw = preset.swatches[settings.theme_mode];
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => handleThemeSelect(preset.id, settings.theme_mode)}
                        className={cn(
                          "flex flex-col gap-2 rounded-[var(--ui-radius-btn)] border p-3 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          active
                            ? "border-accent bg-muted ring-1 ring-accent"
                            : "border-border bg-card hover:bg-muted/60",
                        )}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="size-4 rounded-full border"
                              style={{ backgroundColor: sw.bg, borderColor: sw.border }}
                            />
                            <span
                              className="size-4 rounded-full border"
                              style={{ backgroundColor: sw.surface, borderColor: sw.border }}
                            />
                            <span
                              className="size-4 rounded-full border"
                              style={{ backgroundColor: sw.accent, borderColor: sw.border }}
                            />
                          </div>
                          {active && <Check className="size-4 text-accent" strokeWidth={2} />}
                        </div>
                        <div>
                          <div className="text-xs font-semibold text-foreground">
                            {preset.label}
                          </div>
                          <div className="text-[11px] text-muted-foreground leading-snug">
                            {preset.description}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Diagnostics & Rotating Logs */}
              <div className="space-y-2.5 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    <FileText className="size-3.5 text-info-foreground" strokeWidth={1.75} />
                    <span>Diagnostics &amp; Rotating Logs</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      className="h-7 gap-1 px-2 text-[11px]"
                      onClick={handleToggleLogs}
                    >
                      {showLogs ? (
                        <ChevronDown className="size-3.5" strokeWidth={1.75} />
                      ) : (
                        <ChevronRight className="size-3.5" strokeWidth={1.75} />
                      )}
                      Recent Logs
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      className="h-7 gap-1 px-2 text-[11px]"
                      onClick={handleOpenLogsFolder}
                    >
                      <FolderOpen className="size-3.5" strokeWidth={1.75} />
                      Open Logs Folder
                    </Button>
                  </div>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Daily rotating logs in{" "}
                  <code className="font-mono text-foreground">
                    %APPDATA%\LightroomCatalogManager\logs
                  </code>{" "}
                  (14 days retained).
                </p>

                {showLogs && (
                  <div className="space-y-1.5 border-t border-border/60 pt-2">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground tabular-nums">
                        Latest Entries ({recentLogs.length})
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={loadRecentLogs}
                        disabled={loadingLogs}
                        className="h-6 gap-1 px-2 text-[11px]"
                      >
                        <RefreshCw
                          className={cn("size-3", loadingLogs && "animate-spin")}
                          strokeWidth={1.75}
                        />
                        Refresh
                      </Button>
                    </div>
                    <pre className="ui-scroll max-h-36 overflow-y-auto whitespace-pre-wrap break-all rounded-[var(--ui-radius-btn)] border border-border bg-card p-2.5 font-mono text-[10px] text-foreground/85">
                      {loadingLogs
                        ? "Loading logs..."
                        : recentLogs.length > 0
                          ? recentLogs.join("\n")
                          : "No log entries yet."}
                    </pre>
                  </div>
                )}
              </div>
            </TabsContent>
          </div>
        </Tabs>

        {/* Footer */}
        <DialogFooter className="flex-row items-center justify-between border-t border-border bg-muted/40 px-6 py-3.5 sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 text-xs text-muted-foreground hover:text-foreground"
            onClick={handleResetDefaults}
          >
            <RotateCcw className="size-4" strokeWidth={1.75} />
            Reset to Defaults
          </Button>

          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" className="h-9" onClick={onClose}>
              Cancel
            </Button>
            <Button type="button" className="h-9" onClick={handleSave} disabled={saving}>
              <Save className="size-4" strokeWidth={1.75} />
              {saving ? "Saving..." : "Save Settings"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
