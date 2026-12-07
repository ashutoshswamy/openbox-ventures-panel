"use client";

import { useOptimistic, useState, useTransition } from "react";
import Link from "next/link";
import { sileo } from "sileo";
import { ListChecks } from "lucide-react";
import { moveTask } from "@/app/projects/actions";
import { PRIORITY, STATUS, type Card, type Status } from "@/lib/projects";
import { fmtDate } from "@/lib/util";
import { Avatar } from "./avatar";

const byPosition = (a: Card, b: Card) => a.position - b.position;

// Kanban columns by status, cards in their saved order. Native drag and drop (mouse): drop on a card = place above it,
// on the column's empty space = last. Keyboard / touch users change status in the task panel.
// base = the page's query string (tab, filters), kept on card links
export function Board({ tasks, today, base }: { tasks: Card[]; today: string; base: string }) {
  const [shown, move] = useOptimistic(tasks, (ts, m: { id: string; status: Status; position: number }) => ts.map((t) => (t.id === m.id ? { ...t, ...m } : t)));
  const [, start] = useTransition();
  const [over, setOver] = useState<Status | null>(null);

  const drop = (e: React.DragEvent, status: Status, before?: string) => {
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
    <div className="grid gap-4 overflow-x-auto pb-2 md:grid-cols-4">
      {(Object.keys(STATUS) as Status[]).map((s) => {
        const col = shown.filter((t) => t.status === s).sort(byPosition);
        return (
          <section
            key={s}
            aria-label={STATUS[s]}
            onDragOver={(e) => { e.preventDefault(); setOver(s); }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null); }}
            onDrop={(e) => drop(e, s)}
            className={`flex min-h-40 flex-col gap-2 rounded-2xl border p-2 transition-colors ${over === s ? "border-text/30 bg-surface-2" : "border-line bg-surface-2/50"}`}
          >
            <h3 className="flex items-baseline gap-2 px-1.5 pt-1 text-sm font-semibold">{STATUS[s]}<span className="font-normal text-muted tabular-nums">{col.length}</span></h3>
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
                  {t.assignee && <span className="ml-auto" title={t.assignee.full_name}><Avatar name={t.assignee.full_name} src={t.assignee.avatar_url} size="size-6 text-[10px]" /></span>}
                </div>
              </Link>
            ))}
          </section>
        );
      })}
    </div>
  );
}
