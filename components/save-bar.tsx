"use client";

import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { RotateCcw, Save } from "lucide-react";

const snap = (form: HTMLFormElement) => JSON.stringify([...new FormData(form)].map(([k, v]) => [k, typeof v === "string" ? v : v.name]));

// Sticky Discard / Save bar for edit forms. Shows only while the surrounding form differs from what was loaded
// (or last saved: ActionForm fires "saved" on the form). Discard = form.reset(), back to the saved values.
// Controlled fields (PersonSelect, PhoneInput) restore themselves on reset via useOnReset.
export function SaveBar({ note, label = <><Save /> Save changes</> }: { note?: React.ReactNode; label?: React.ReactNode }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    const form = anchor.current?.closest("form");
    if (!form) return;
    let base = snap(form);
    // deferred: controlled inputs update their hidden fields after React handles the event
    const check = () => setTimeout(() => setDirty(snap(form) !== base));
    const rebase = () => { base = snap(form); setDirty(false); };
    const events = ["input", "change", "reset"] as const;
    events.forEach((t) => form.addEventListener(t, check));
    form.addEventListener("saved", rebase);
    return () => { events.forEach((t) => form.removeEventListener(t, check)); form.removeEventListener("saved", rebase); };
  }, []);

  return (
    <>
      <span ref={anchor} hidden />
      {dirty && (
        <div role="region" aria-label="Unsaved changes" className="rise sticky bottom-4 z-10 mt-2 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface/95 p-3 pl-4 shadow-lg backdrop-blur sm:col-span-full">
          <p className="text-sm text-muted">{note ?? "You have unsaved changes."}</p>
          <div className="flex gap-2">
            <button type="reset" className="btn btn-ghost"><RotateCcw /> Discard</button>
            <button className="btn btn-primary">{label}</button>
          </div>
        </div>
      )}
    </>
  );
}

// For controlled form fields: run `fn` when the surrounding form is reset (Discard), so React state follows.
export function useOnReset(el: React.RefObject<HTMLElement | null>, fn: () => void) {
  const latest = useRef(fn);
  useEffect(() => { latest.current = fn; });
  useEffect(() => {
    const form = el.current?.closest("form");
    const on = () => flushSync(() => latest.current()); // hidden inputs restored before SaveBar re-checks
    form?.addEventListener("reset", on);
    return () => form?.removeEventListener("reset", on);
  }, [el]);
}
