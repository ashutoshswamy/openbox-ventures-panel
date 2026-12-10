"use client";

import { useEffect, useOptimistic, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { sileo } from "sileo";
import { ArrowLeft, ArrowRight, Ellipsis, ListChecks, ListTodo, Plus, Trash2 } from "lucide-react";
import { addColumn, deleteColumn, moveColumn, moveTask, renameColumn } from "@/app/projects/actions";
import { PRIORITY, tagTone, type Card, type Column } from "@/lib/projects";
import { ActionForm } from "./action-form";
import { fmtDate } from "@/lib/util";
import { Avatar } from "./avatar";

const byPosition = (a: Card, b: Card) => a.position - b.position;

// Kanban columns by status, cards in their saved order. Drop on a card = place above it, on the column's empty space = last.
// Mouse: native drag and drop. Touch: press and hold a card (350 ms), then drag; a quick swipe still scrolls.
// Keyboard users change status in the task panel.
// base = the page's query string (tab, filters), kept on card links. spaceId: columns are the space's, editable here.
export function Board({ tasks, today, base, columns, spaceId }: { tasks: Card[]; today: string; base: string; columns: Column[]; spaceId?: string }) {
  const [shown, move] = useOptimistic(tasks, (ts, m: { id: string; status: string; position: number }) => ts.map((t) => (t.id === m.id ? { ...t, ...m } : t)));
  const [, start] = useTransition();
  const [over, setOver] = useState<string | null>(null);
  const [ghost, setGhost] = useState<{ id: string; x: number; y: number } | null>(null);
  const touch = useRef<{ id: string; x: number; y: number; on: boolean; timer: number } | null>(null);

  const place = (id: string, status: string, before?: string) => {
    if (!id || id === before) return;
    const col = shown.filter((t) => t.status === status && t.id !== id).sort(byPosition);
    const i = before ? col.findIndex((t) => t.id === before) : -1;
    // ponytail: midpoint of the neighbours; doubles allow ~50 drops into the same gap before ties, fine for a team board
    const position = i < 0 ? (col.at(-1)?.position ?? 0) + 1 : i === 0 ? col[0].position - 1 : (col[i - 1].position + col[i].position) / 2;
    start(async () => {
      move({ id, status, position });
      const err = await moveTask(id, status, position).catch(() => "Something went wrong. Try again.");
      if (err) sileo.error({ title: "Couldn't move the task", description: err });
    });
  };
  const placeRef = useRef(place);
  useEffect(() => { placeRef.current = place; });

  const drop = (e: React.DragEvent, status: string, before?: string) => {
    e.preventDefault();
    e.stopPropagation(); // a card drop must not also run its column's
    setOver(null);
    place(e.dataTransfer.getData("text/plain"), status, before);
  };

  // touch drag: document listeners so the page doesn't scroll while a card is held (touchmove must be non-passive)
  useEffect(() => {
    const at = (x: number, y: number) => {
      const hit = document.elementFromPoint(x, y);
      return { col: hit?.closest<HTMLElement>("[data-col]")?.dataset.col, card: hit?.closest<HTMLElement>("[data-card]")?.dataset.card };
    };
    const moveT = (e: TouchEvent) => {
      const d = touch.current;
      const t = e.touches[0];
      if (!d || !t) return;
      if (!d.on) {
        if (Math.hypot(t.clientX - d.x, t.clientY - d.y) > 8) { clearTimeout(d.timer); touch.current = null; } // a scroll, not a hold
        return;
      }
      e.preventDefault();
      setGhost({ id: d.id, x: t.clientX, y: t.clientY });
      setOver(at(t.clientX, t.clientY).col ?? null);
    };
    const end = (e: TouchEvent) => {
      const d = touch.current;
      touch.current = null;
      if (!d) return;
      clearTimeout(d.timer);
      if (!d.on) return;
      e.preventDefault(); // no click: the card link must not open
      setGhost(null);
      setOver(null);
      const t = e.changedTouches[0];
      const { col, card } = at(t.clientX, t.clientY);
      if (col) placeRef.current(d.id, col, card);
    };
    const cancel = () => { if (touch.current) clearTimeout(touch.current.timer); touch.current = null; setGhost(null); setOver(null); };
    document.addEventListener("touchmove", moveT, { passive: false });
    document.addEventListener("touchend", end, { passive: false });
    document.addEventListener("touchcancel", cancel);
    return () => {
      document.removeEventListener("touchmove", moveT);
      document.removeEventListener("touchend", end);
      document.removeEventListener("touchcancel", cancel);
    };
  }, []);

  const hold = (e: React.TouchEvent, id: string) => {
    const t = e.touches[0];
    const d = { id, x: t.clientX, y: t.clientY, on: false, timer: 0 };
    d.timer = window.setTimeout(() => {
      if (touch.current !== d) return;
      d.on = true;
      setGhost({ id, x: d.x, y: d.y });
      navigator.vibrate?.(15);
    }, 350);
    touch.current = d;
  };
  const dragged = ghost && shown.find((t) => t.id === ghost.id);

  return (
    <div className="grid auto-cols-[minmax(15rem,1fr)] grid-flow-col gap-4 overflow-x-auto pb-2">
      {columns.map(({ key: s, name }, ci) => {
        const col = shown.filter((t) => t.status === s).sort(byPosition);
        return (
          <section
            key={s}
            data-col={s}
            aria-label={name}
            onDragOver={(e) => { e.preventDefault(); setOver(s); }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null); }}
            onDrop={(e) => drop(e, s)}
            className={`flex min-h-40 flex-col gap-2 rounded-2xl border p-2 transition-colors ${over === s ? "border-text/30 bg-surface-2" : "border-line bg-surface-2/50"}`}
          >
            <div className="flex items-center gap-2 px-1.5 pt-1">
              <h3 className="min-w-0 flex-1 truncate text-sm font-semibold">{name} <span className="font-normal text-muted tabular-nums">{col.length}</span></h3>
              {spaceId && <ColumnMenu spaceId={spaceId} col={{ key: s, name }} first={ci === 0} last={ci === columns.length - 1} empty={!tasks.some((t) => t.status === s)} />}
            </div>
            {col.map((t) => (
              <Link
                key={t.id}
                data-card={t.id}
                href={`?${base ? base + "&" : ""}task=${t.id}`}
                scroll={false}
                draggable
                onDragStart={(e) => e.dataTransfer.setData("text/plain", t.id)}
                onDrop={(e) => drop(e, s, t.id)}
                onTouchStart={(e) => hold(e, t.id)}
                onContextMenu={(e) => { if (touch.current) e.preventDefault(); }}
                className={`block cursor-grab rounded-xl border border-line bg-surface p-3 shadow-[0_1px_2px_rgb(24_24_27/0.05)] transition select-none [-webkit-touch-callout:none] hover:border-text/30 active:cursor-grabbing ${ghost?.id === t.id ? "opacity-40" : ""}`}
              >
                <CardBody t={t} done={s === "done"} today={today} />
              </Link>
            ))}
          </section>
        );
      })}
      {spaceId && (
        <ActionForm action={addColumn} success="Column added" className="flex h-fit gap-2 rounded-2xl border border-dashed border-line p-2">
          <input type="hidden" name="space_id" value={spaceId} />
          <input name="name" required maxLength={40} placeholder="Add a column" aria-label="New column name" className="input h-9 min-w-0 flex-1" />
          <button className="btn btn-icon h-9" title="Add column" aria-label="Add column"><Plus /></button>
        </ActionForm>
      )}
      {ghost && dragged && (
        <div aria-hidden className="pointer-events-none fixed z-50 w-60 -translate-x-1/2 -translate-y-1/2 rotate-2 rounded-xl border border-text/30 bg-surface p-3 shadow-lg" style={{ left: ghost.x, top: ghost.y }}>
          <CardBody t={dragged} done={dragged.status === "done"} today={today} />
        </div>
      )}
    </div>
  );
}

function CardBody({ t, done, today }: { t: Card; done: boolean; today: string }) {
  return (
    <>
      <p className={`text-sm leading-snug break-words ${done ? "text-muted line-through" : ""}`}>{t.title}</p>
      {!!t.tags?.length && (
        <div className="mt-2 flex flex-wrap gap-1">{t.tags.slice(0, 3).map((g) => <span key={g} className={`badge ${tagTone(g)}`}>{g}</span>)}{t.tags.length > 3 && <span className="badge">+{t.tags.length - 3}</span>}</div>
      )}
      <div className="mt-2 flex items-center gap-2">
        {t.priority !== "normal" && <span className={`badge ${PRIORITY[t.priority][1]}`}>{PRIORITY[t.priority][0]}</span>}
        {t.due_on && <span className={`text-xs tabular-nums ${!done && t.due_on < today ? "font-medium text-red" : "text-muted"}`}>{t.start_on ? `${fmtDate(t.start_on)} – ` : ""}{fmtDate(t.due_on)}</span>}
        {t.sub && <span className="inline-flex items-center gap-1 text-xs text-muted tabular-nums" title="Subtasks done"><ListChecks className="size-3.5" />{t.sub[0]}/{t.sub[1]}</span>}
        {t.check && <span className="inline-flex items-center gap-1 text-xs text-muted tabular-nums" title="Checklist done"><ListTodo className="size-3.5" />{t.check[0]}/{t.check[1]}</span>}
        {t.board && <span className="truncate text-xs text-muted">{t.board}</span>}
        {!!t.assignees.length && (
          <span className="ml-auto flex -space-x-1.5" title={t.assignees.map((a) => a.full_name).join(", ")}>
            {t.assignees.slice(0, 3).map((a) => <Avatar key={a.id} name={a.full_name} src={a.avatar_url} size="size-6 text-[10px] ring-2 ring-surface" />)}
            {t.assignees.length > 3 && <span className="grid size-6 place-items-center rounded-full bg-surface-2 text-[10px] ring-2 ring-surface">+{t.assignees.length - 3}</span>}
          </span>
        )}
      </div>
    </>
  );
}

// Rename, move left / right, delete (empty custom columns only; To do and Done always stay)
function ColumnMenu({ spaceId, col, first, last, empty }: { spaceId: string; col: Column; first: boolean; last: boolean; empty: boolean }) {
  const fixed = col.key === "todo" || col.key === "done";
  return (
    <details className="relative">
      <summary className="btn btn-ghost btn-icon h-7 list-none [&::-webkit-details-marker]:hidden" title="Column options" aria-label={`${col.name} options`}><Ellipsis /></summary>
      <div className="absolute right-0 z-20 mt-1 w-60 space-y-2 rounded-xl border border-line bg-surface p-3 shadow-lg">
        <ActionForm action={renameColumn} keep success="Column renamed" className="flex gap-2">
          <input type="hidden" name="space_id" value={spaceId} />
          <input type="hidden" name="key" value={col.key} />
          <input name="name" required maxLength={40} defaultValue={col.name} aria-label="Column name" className="input h-9 min-w-0 flex-1" />
          <button className="btn h-9">Save</button>
        </ActionForm>
        <div className="flex gap-1">
          <ActionForm action={moveColumn.bind(null, spaceId, col.key, -1)} success={false} className="flex-1"><button disabled={first} className="btn btn-ghost h-8 w-full"><ArrowLeft /> Left</button></ActionForm>
          <ActionForm action={moveColumn.bind(null, spaceId, col.key, 1)} success={false} className="flex-1"><button disabled={last} className="btn btn-ghost h-8 w-full">Right <ArrowRight /></button></ActionForm>
        </div>
        {!fixed && (
          <ActionForm action={deleteColumn} success="Column deleted" confirm={`Delete the ${col.name} column?`}>
            <input type="hidden" name="space_id" value={spaceId} />
            <input type="hidden" name="key" value={col.key} />
            <button disabled={!empty} title={empty ? undefined : "Move its tasks out first"} className="btn btn-ghost btn-danger h-8 w-full"><Trash2 /> Delete column</button>
          </ActionForm>
        )}
      </div>
    </details>
  );
}
