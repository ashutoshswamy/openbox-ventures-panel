"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Check, Monitor, Palette } from "lucide-react";
import { SCHEME_OF, THEMES } from "@/lib/themes";

const dark = () => matchMedia("(prefers-color-scheme: dark)");

// Choice lives in localStorage (per browser): a theme id, or absent = follow the OS (light / dark).
function read() {
  try {
    const t = localStorage.getItem("theme");
    return t && SCHEME_OF[t] ? t : "system";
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

function apply(choice: string) {
  const id = choice === "system" ? (dark().matches ? "dark" : "light") : choice;
  document.documentElement.dataset.theme = id;
  document.documentElement.dataset.scheme = SCHEME_OF[id];
}

export function ThemeToggle({ className = "" }: { className?: string }) {
  const choice = useSyncExternalStore(subscribe, read, () => null);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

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

  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => box.current && !box.current.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, [open]);

  const pick = (c: string) => {
    try {
      if (c === "system") localStorage.removeItem("theme");
      else localStorage.setItem("theme", c);
    } catch {}
    apply(c);
    window.dispatchEvent(new Event("themechange"));
    setOpen(false);
  };

  const row = (active: boolean) => `flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-sm transition-colors ${active ? "bg-surface-2 font-medium" : "hover:bg-surface-2"}`;
  return (
    <div ref={box} className={`inline-block ${className.includes("absolute") ? "" : "relative"} ${className}`}>
      <button type="button" aria-haspopup="menu" aria-expanded={open} title="Theme" onClick={() => setOpen((o) => !o)}
        className="grid size-8 cursor-pointer place-items-center rounded-lg border border-line bg-surface-2 text-muted transition-colors hover:text-text">
        <Palette className="size-4" strokeWidth={2} />
        <span className="sr-only">Theme</span>
      </button>
      {open && (
        <div role="radiogroup" aria-label="Theme" className="absolute right-0 top-full z-50 mt-2 max-h-[70vh] w-60 overflow-y-auto rounded-xl border border-line bg-surface p-1.5 shadow-2xl">
          <button type="button" role="radio" aria-checked={choice === "system"} onClick={() => pick("system")} className={row(choice === "system")}>
            <Monitor className="size-4 text-muted" /> <span className="flex-1">System</span> {choice === "system" && <Check className="size-4" />}
          </button>
          {(["light", "dark"] as const).map((scheme) => (
            <div key={scheme}>
              <p className="px-2 pt-2 pb-1 text-[11px] font-medium tracking-wide text-muted uppercase">{scheme}</p>
              {THEMES.filter((t) => t.scheme === scheme).map((t) => (
                <button key={t.id} type="button" role="radio" aria-checked={choice === t.id} onClick={() => pick(t.id)} className={row(choice === t.id)}>
                  <span className="flex shrink-0 overflow-hidden rounded-full ring-1 ring-line">
                    {t.swatch.map((c, i) => <span key={i} className="size-4" style={{ background: c }} />)}
                  </span>
                  <span className="flex-1 truncate">{t.label}</span>
                  {choice === t.id && <Check className="size-4" />}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
