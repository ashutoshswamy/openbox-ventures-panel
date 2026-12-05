"use client";

import { useEffect, useSyncExternalStore } from "react";
import { Monitor, Moon, Sun } from "lucide-react";

type Choice = "light" | "dark" | "system";
const OPTIONS = [
  ["light", Sun, "Light"],
  ["dark", Moon, "Dark"],
  ["system", Monitor, "System"],
] as const;

const dark = () => matchMedia("(prefers-color-scheme: dark)");

// Choice lives in localStorage (per browser); absent = follow the OS.
function read(): Choice {
  try {
    const t = localStorage.getItem("theme");
    return t === "light" || t === "dark" ? t : "system";
  } catch {
    return "system";
  }
}

function subscribe(cb: () => void) {
  window.addEventListener("storage", cb); // other tabs
  window.addEventListener("themechange", cb); // this tab
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener("themechange", cb);
  };
}

function apply(choice: Choice) {
  document.documentElement.dataset.theme = choice === "system" ? (dark().matches ? "dark" : "light") : choice;
}

export function ThemeToggle({ className = "" }: { className?: string }) {
  const choice = useSyncExternalStore(subscribe, read, () => null);

  // keep <html data-theme> in step (other tabs, and the OS while on "system")
  useEffect(() => {
    if (!choice) return;
    apply(choice);
    if (choice !== "system") return;
    const mq = dark();
    const onChange = () => apply("system");
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [choice]);

  const pick = (c: Choice) => {
    try {
      if (c === "system") localStorage.removeItem("theme");
      else localStorage.setItem("theme", c);
    } catch {}
    apply(c);
    window.dispatchEvent(new Event("themechange"));
  };

  return (
    <div role="radiogroup" aria-label="Theme" className={`inline-flex rounded-lg border border-line bg-surface-2 p-0.5 ${className}`}>
      {OPTIONS.map(([value, Icon, label]) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={choice === value}
          title={label}
          onClick={() => pick(value)}
          className={`grid size-7 cursor-pointer place-items-center rounded-md transition-colors ${
            choice === value ? "bg-surface text-text shadow-sm" : "text-muted hover:text-text"
          }`}
        >
          <Icon className="size-3.5" strokeWidth={2} />
          <span className="sr-only">{label}</span>
        </button>
      ))}
    </div>
  );
}

// Accent colour: independent of light / dark. Saved in localStorage; absent = the default zinc palette (see globals.css).
const ACCENTS = [["", "Zinc", "#52525b"], ["indigo", "Indigo", "#4f46e5"], ["emerald", "Emerald", "#047857"], ["rose", "Rose", "#e11d48"], ["amber", "Amber", "#b45309"], ["sky", "Sky", "#0369a1"]] as const;

function readAccent() {
  try { return localStorage.getItem("accent") ?? ""; } catch { return ""; }
}

export function AccentPicker({ className = "" }: { className?: string }) {
  const accent = useSyncExternalStore(subscribe, readAccent, () => null);

  const pick = (a: string) => {
    try { if (a) localStorage.setItem("accent", a); else localStorage.removeItem("accent"); } catch {}
    if (a) document.documentElement.dataset.accent = a; else delete document.documentElement.dataset.accent;
    window.dispatchEvent(new Event("themechange"));
  };

  return (
    <div role="radiogroup" aria-label="Accent colour" className={`inline-flex items-center gap-1.5 ${className}`}>
      {ACCENTS.map(([value, label, hex]) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={accent === value}
          title={label}
          onClick={() => pick(value)}
          style={{ background: hex }}
          className={`size-6 cursor-pointer rounded-full ring-offset-2 ring-offset-bg transition-shadow ${accent === value ? "ring-2 ring-text" : "hover:ring-2 hover:ring-line"}`}
        >
          <span className="sr-only">{label}</span>
        </button>
      ))}
    </div>
  );
}
