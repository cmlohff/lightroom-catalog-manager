import { Check, Moon, Palette, Sun } from "lucide-react";
import type React from "react";
import { cn } from "@/lib/utils";
import type { AppSettings, ThemeMode, ThemePreset } from "../../types";
import { Label } from "../ui/label";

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

interface AppearanceTabProps {
  settings: AppSettings;
  onSelectTheme: (preset: ThemePreset, mode: ThemeMode) => void;
}

export const AppearanceTab: React.FC<AppearanceTabProps> = ({ settings, onSelectTheme }) => (
  <div className="space-y-4">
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
          onClick={() => onSelectTheme(settings.theme_preset, "dark")}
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
          onClick={() => onSelectTheme(settings.theme_preset, "light")}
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
              onClick={() => onSelectTheme(preset.id, settings.theme_mode)}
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
                <div className="text-xs font-semibold text-foreground">{preset.label}</div>
                <div className="text-[11px] leading-snug text-muted-foreground">
                  {preset.description}
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  </div>
);
