// Colour themes. The CSS variables for each live in app/globals.css (:root[data-theme="<id>"]); "light" and "dark" are the base palettes there.
// swatch = [page background, accent, text] for the picker.
export type Scheme = "light" | "dark";
export const THEMES: { id: string; label: string; scheme: Scheme; swatch: [string, string, string] }[] = [
  { id: "light", label: "Light", scheme: "light", swatch: ["#fafafa", "#18181b", "#18181b"] },
  { id: "dark", label: "Dark", scheme: "dark", swatch: ["#0b0b0d", "#ededef", "#ededef"] },
  { id: "catppuccin-latte", label: "Catppuccin Latte", scheme: "light", swatch: ["#eff1f5", "#8839ef", "#4c4f69"] },
  { id: "catppuccin-frappe", label: "Catppuccin Frappé", scheme: "dark", swatch: ["#303446", "#ca9ee6", "#c6d0f5"] },
  { id: "catppuccin-macchiato", label: "Catppuccin Macchiato", scheme: "dark", swatch: ["#24273a", "#c6a0f6", "#cad3f5"] },
  { id: "catppuccin-mocha", label: "Catppuccin Mocha", scheme: "dark", swatch: ["#1e1e2e", "#cba6f7", "#cdd6f4"] },
  { id: "ayu-light", label: "Ayu Light", scheme: "light", swatch: ["#fcfcfc", "#e08a1a", "#4f5459"] },
  { id: "ayu-mirage", label: "Ayu Mirage", scheme: "dark", swatch: ["#1f2430", "#ffcc66", "#cccac2"] },
  { id: "ayu-dark", label: "Ayu Dark", scheme: "dark", swatch: ["#0b0e14", "#e6b450", "#bfbdb6"] },
  { id: "nord", label: "Nord", scheme: "dark", swatch: ["#2e3440", "#88c0d0", "#eceff4"] },
  { id: "dracula", label: "Dracula", scheme: "dark", swatch: ["#282a36", "#bd93f9", "#f8f8f2"] },
  { id: "gruvbox", label: "Gruvbox Dark", scheme: "dark", swatch: ["#282828", "#fabd2f", "#ebdbb2"] },
  { id: "tokyo-night", label: "Tokyo Night", scheme: "dark", swatch: ["#1a1b26", "#7aa2f7", "#c0caf5"] },
]
export const SCHEME_OF: Record<string, Scheme> = Object.fromEntries(THEMES.map((t) => [t.id, t.scheme]));
