export type ThemeId =
  | "debian"
  | "catppuccin"
  | "dracula"
  | "nord"
  | "matrix"
  | "oled-crimson"
  | "oled-cyan"
  | "oled-amber";

export interface ThemePalette {
  id: ThemeId;
  name: string;
  description: string;
  desktopBg: string;
  desktopPatternFg: string;
  taskbarBg: string;
  taskbarFg: string;
  accent: string;
  accentFg: string;
  windowBg: string;
  windowFg: string;
  windowBorderActive: string;
  windowBorderInactive: string;
  titleBarActiveBg: string;
  titleBarActiveFg: string;
  titleBarInactiveBg: string;
  titleBarInactiveFg: string;
  surfaceBg: string;
  mutedFg: string;
  success: string;
  warning: string;
  danger: string;
  selectionBg: string;
  selectionFg: string;
  cursorBg: string;
  cursorFg: string;
}

export const THEMES: Record<ThemeId, ThemePalette> = {
  debian: {
    id: "debian",
    name: "Debian Classic",
    description: "Vermelho Debian rubi com azul escuro grafite",
    desktopBg: "#121824",
    desktopPatternFg: "#1d273b",
    taskbarBg: "#0b0f17",
    taskbarFg: "#e2e8f0",
    accent: "#d70a53",
    accentFg: "#ffffff",
    windowBg: "#181e2c",
    windowFg: "#e5e9f0",
    windowBorderActive: "#d70a53",
    windowBorderInactive: "#3a455d",
    titleBarActiveBg: "#d70a53",
    titleBarActiveFg: "#ffffff",
    titleBarInactiveBg: "#252e42",
    titleBarInactiveFg: "#94a3b8",
    surfaceBg: "#101520",
    mutedFg: "#7b8ba6",
    success: "#22c55e",
    warning: "#f59e0b",
    danger: "#ef4444",
    selectionBg: "#2d3b59",
    selectionFg: "#ffffff",
    cursorBg: "#f8fafc",
    cursorFg: "#0f172a",
  },
  catppuccin: {
    id: "catppuccin",
    name: "Catppuccin Mocha",
    description: "Pastel suave escuro com lilás e azul",
    desktopBg: "#1e1e2e",
    desktopPatternFg: "#313244",
    taskbarBg: "#11111b",
    taskbarFg: "#cdd6f4",
    accent: "#cba6f7",
    accentFg: "#11111b",
    windowBg: "#181825",
    windowFg: "#cdd6f4",
    windowBorderActive: "#cba6f7",
    windowBorderInactive: "#45475a",
    titleBarActiveBg: "#cba6f7",
    titleBarActiveFg: "#11111b",
    titleBarInactiveBg: "#313244",
    titleBarInactiveFg: "#a6adc8",
    surfaceBg: "#11111b",
    mutedFg: "#6c7086",
    success: "#a6e3a1",
    warning: "#f9e2af",
    danger: "#f38ba8",
    selectionBg: "#45475a",
    selectionFg: "#cdd6f4",
    cursorBg: "#f5e0dc",
    cursorFg: "#11111b",
  },
  dracula: {
    id: "dracula",
    name: "Dracula",
    description: "Roxo vibrante e ciano neon",
    desktopBg: "#21222c",
    desktopPatternFg: "#343746",
    taskbarBg: "#191a21",
    taskbarFg: "#f8f8f2",
    accent: "#bd93f9",
    accentFg: "#191a21",
    windowBg: "#282a36",
    windowFg: "#f8f8f2",
    windowBorderActive: "#bd93f9",
    windowBorderInactive: "#44475a",
    titleBarActiveBg: "#bd93f9",
    titleBarActiveFg: "#191a21",
    titleBarInactiveBg: "#44475a",
    titleBarInactiveFg: "#bfc7d5",
    surfaceBg: "#1e1f29",
    mutedFg: "#6272a4",
    success: "#50fa7b",
    warning: "#f1fa8c",
    danger: "#ff5555",
    selectionBg: "#44475a",
    selectionFg: "#f8f8f2",
    cursorBg: "#ff79c6",
    cursorFg: "#191a21",
  },
  nord: {
    id: "nord",
    name: "Nord Polar",
    description: "Tons árticos azul-gelo de alto contraste",
    desktopBg: "#242933",
    desktopPatternFg: "#3b4252",
    taskbarBg: "#1c2028",
    taskbarFg: "#eceff4",
    accent: "#88c0d0",
    accentFg: "#1c2028",
    windowBg: "#2e3440",
    windowFg: "#eceff4",
    windowBorderActive: "#88c0d0",
    windowBorderInactive: "#4c566a",
    titleBarActiveBg: "#5e81ac",
    titleBarActiveFg: "#eceff4",
    titleBarInactiveBg: "#3b4252",
    titleBarInactiveFg: "#d8dee9",
    surfaceBg: "#232831",
    mutedFg: "#7b88a1",
    success: "#a3be8c",
    warning: "#ebcb8b",
    danger: "#bf616a",
    selectionBg: "#434c5e",
    selectionFg: "#eceff4",
    cursorBg: "#8fbcbb",
    cursorFg: "#1c2028",
  },
  matrix: {
    id: "matrix",
    name: "Matrix CRT",
    description: "Fósforo verde retrô em fundo preto absoluto",
    desktopBg: "#030a04",
    desktopPatternFg: "#0b2410",
    taskbarBg: "#000000",
    taskbarFg: "#00ff66",
    accent: "#00e65c",
    accentFg: "#001407",
    windowBg: "#051107",
    windowFg: "#4dff88",
    windowBorderActive: "#00ff66",
    windowBorderInactive: "#14532d",
    titleBarActiveBg: "#00b347",
    titleBarActiveFg: "#001407",
    titleBarInactiveBg: "#0a2914",
    titleBarInactiveFg: "#22c55e",
    surfaceBg: "#020803",
    mutedFg: "#166534",
    success: "#00ff66",
    warning: "#bef264",
    danger: "#ff3b3b",
    selectionBg: "#14532d",
    selectionFg: "#bbf7d0",
    cursorBg: "#00ff66",
    cursorFg: "#000000",
  },
  "oled-crimson": {
    id: "oled-crimson",
    name: "OLED Debian Pitch",
    description: "Preto 100% OLED (#000000) com rubi Debian",
    desktopBg: "#000000",
    desktopPatternFg: "#141414",
    taskbarBg: "#000000",
    taskbarFg: "#f1f5f9",
    accent: "#ff1e56",
    accentFg: "#ffffff",
    windowBg: "#000000",
    windowFg: "#f1f5f9",
    windowBorderActive: "#ff1e56",
    windowBorderInactive: "#262626",
    titleBarActiveBg: "#ff1e56",
    titleBarActiveFg: "#ffffff",
    titleBarInactiveBg: "#0f0f0f",
    titleBarInactiveFg: "#737373",
    surfaceBg: "#000000",
    mutedFg: "#6b7280",
    success: "#22c55e",
    warning: "#fbbf24",
    danger: "#ff3b5c",
    selectionBg: "#1f1218",
    selectionFg: "#ffffff",
    cursorBg: "#ffffff",
    cursorFg: "#000000",
  },
  "oled-cyan": {
    id: "oled-cyan",
    name: "OLED Midnight Cyan",
    description: "Preto 100% OLED (#000000) com ciano eletrico",
    desktopBg: "#000000",
    desktopPatternFg: "#111827",
    taskbarBg: "#000000",
    taskbarFg: "#e2e8f0",
    accent: "#00e5ff",
    accentFg: "#000000",
    windowBg: "#000000",
    windowFg: "#e2e8f0",
    windowBorderActive: "#00e5ff",
    windowBorderInactive: "#1f2937",
    titleBarActiveBg: "#00b8d4",
    titleBarActiveFg: "#000000",
    titleBarInactiveBg: "#0b0f14",
    titleBarInactiveFg: "#64748b",
    surfaceBg: "#000000",
    mutedFg: "#64748b",
    success: "#00e676",
    warning: "#ffd54f",
    danger: "#ff5252",
    selectionBg: "#082f49",
    selectionFg: "#f0f9ff",
    cursorBg: "#00e5ff",
    cursorFg: "#000000",
  },
  "oled-amber": {
    id: "oled-amber",
    name: "OLED Amber Mono",
    description: "Preto 100% OLED (#000000) com ambar retro",
    desktopBg: "#000000",
    desktopPatternFg: "#1a1200",
    taskbarBg: "#000000",
    taskbarFg: "#ffb000",
    accent: "#ffb000",
    accentFg: "#000000",
    windowBg: "#000000",
    windowFg: "#ffd166",
    windowBorderActive: "#ffb000",
    windowBorderInactive: "#3d2900",
    titleBarActiveBg: "#d97706",
    titleBarActiveFg: "#000000",
    titleBarInactiveBg: "#140d00",
    titleBarInactiveFg: "#92400e",
    surfaceBg: "#000000",
    mutedFg: "#8a5a00",
    success: "#facc15",
    warning: "#fb923c",
    danger: "#ef4444",
    selectionBg: "#2e1d00",
    selectionFg: "#fffbeb",
    cursorBg: "#ffb000",
    cursorFg: "#000000",
  },
};

export const THEME_LIST: ThemePalette[] = Object.values(THEMES);

export function getTheme(id: ThemeId): ThemePalette {
  return THEMES[id] ?? THEMES.debian;
}
