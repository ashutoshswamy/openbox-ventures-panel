"use client";

import { useOptimistic, useState, useTransition } from "react";
import Link from "next/link";
import { sileo } from "sileo";
import { ArrowLeft, ArrowRight, Ellipsis, ListChecks, Plus, Trash2 } from "lucide-react";
import { addColumn, deleteColumn, moveColumn, moveTask, renameColumn } from "@/app/projects/actions";
import { PRIORITY, type Card, type Column } from "@/lib/projects";
import { ActionForm } from "./action-form";
import { fmtDate } from "@/lib/util";
import { Avatar } from "./avatar";

const byPosition = (a: Card, b: Card) => a.position - b.position;

// Kanban columns by status, cards in their saved order. Native drag and drop (mouse): drop on a card = place above it,
// on the column's empty space = last. Keyboard / touch users change status in the task panel.
// base = the page's query string (tab, filters), kept on card links. spaceId: columns are the space's, editable here.
export function Board({ tasks, today, base, columns, spaceId }: { tasks: Card[]; today: string; base: string; columns: Column[]; spaceId?: string }) {
  const [shown, move] = useOptimistic(tasks, (ts, m: { id: string; status: string; position: number }) => ts.map((t) => (t.id === m.id ? { ...t, ...m } : t)));
  const [, start] = useTransition();
  const [over, setOver] = useState<string | null>(null);

  const drop = (e: React.DragEvent, status: string, before?: string) => {
    e.preventDefault();
    e.stopPropagation(); // a card drop must not also run its column's
    setOver(null);
    const id = e.dataTransfer.getData("text/plain");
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

  return (
    <div className="grid auto-cols-[minmax(15rem,1fr)] grid-flow-col gap-4 overflow-x-auto pb-2">
      {columns.map(({ key: s, name }, ci) => {
        const col = shown.filter((t) => t.status === s).sort(byPosition);
        return (
          <section
            key={s}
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
                href={`?${base ? base + "&" : ""}task=${t.id}`}
                scroll={false}
                draggable
                onDragStart={(e) => e.dataTransfer.setData("text/plain", t.id)}
                onDrop={(e) => drop(e, s, t.id)}
                className="block cursor-grab rounded-xl border border-line bg-surface p-3 shadow-[0_1px_2px_rgb(24_24_27/0.05)] transition hover:border-text/30 active:cursor-grabbing"
              >
                <p className={`text-sm leading-snug break-words ${s === "done" ? "text-muted line-through" : ""}`}>{t.title}</p>
                <div className="mt-2 flex items-center gap-2">
                  {t.priority !== "normal" && <span className={`badge ${PRIORITY[t.priority][1]}`}>{PRIORITY[t.priority][0]}</span>}
                  {t.due_on && <span className={`text-xs tabular-nums ${s !== "done" && t.due_on < today ? "font-medium text-red" : "text-muted"}`}>{fmtDate(t.due_on)}</span>}
                  {t.sub && <span className="inline-flex items-center gap-1 text-xs text-muted tabular-nums" title="Subtasks done"><ListChecks className="size-3.5" />{t.sub[0]}/{t.sub[1]}</span>}
                  {t.board && <span className="truncate text-xs text-muted">{t.board}</span>}
                {t.assignee && <span className="ml-auto" title={t.assignee.full_name}><Avatar name={t.assignee.full_name} src={t.assignee.avatar_url} size="size-6 text-[10px]" /></span>}
                </div>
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
    </div>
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
