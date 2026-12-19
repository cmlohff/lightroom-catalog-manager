import type { ThemeMode, ThemePreset } from "@/types";

export const THEME_PRESET_KEY = "lcm_theme_preset";
export const THEME_MODE_KEY = "lcm_theme_mode";
const LEGACY_THEME_KEY = "lcm_theme";

export const DEFAULT_THEME_PRESET: ThemePreset = "darkroom";
export const DEFAULT_THEME_MODE: ThemeMode = "dark";

export const THEME_PRESETS: readonly ThemePreset[] = [
  "darkroom",
  "charcoal",
  "antigravity",
  "neutral",
];

export function normalizeThemePreset(value?: string | null): ThemePreset {
  const normalized = value?.trim().toLowerCase();
  if (
    normalized === "darkroom" ||
    normalized === "charcoal" ||
    normalized === "antigravity" ||
    normalized === "neutral"
  ) {
    return normalized;
  }
  return DEFAULT_THEME_PRESET;
}

export function normalizeThemeMode(value?: string | null): ThemeMode {
  return value?.trim().toLowerCase() === "light" ? "light" : "dark";
}

export function readCachedTheme(): { preset: ThemePreset; mode: ThemeMode } {
  const cachedPreset = localStorage.getItem(THEME_PRESET_KEY);
  const cachedMode = localStorage.getItem(THEME_MODE_KEY);
  const legacyMode = localStorage.getItem(LEGACY_THEME_KEY);

  return {
    preset: normalizeThemePreset(cachedPreset),
    mode: normalizeThemeMode(cachedMode ?? legacyMode),
  };
}

export function cacheTheme(preset: ThemePreset, mode: ThemeMode): void {
  localStorage.setItem(THEME_PRESET_KEY, preset);
  localStorage.setItem(THEME_MODE_KEY, mode);
  localStorage.setItem(LEGACY_THEME_KEY, mode);
}

export function applyDocumentTheme(preset: ThemePreset, mode: ThemeMode): void {
  const root = document.documentElement;
  if (preset === "neutral") {
    root.removeAttribute("data-theme");
  } else {
    root.setAttribute("data-theme", preset);
  }
  root.setAttribute("data-mode", mode);
  if (mode === "dark") {
    root.classList.add("dark");
  } else {
    root.classList.remove("dark");
  }
  root.style.colorScheme = mode;
}
