import Link from "next/link";
import { ArrowRight, SquareKanban } from "lucide-react";
import { db } from "@/lib/supabase";
import { todayIn } from "@/lib/util";

// Overview card: every project the viewer can see (RLS: owned / member; admins all), most overdue first.
// Counts top-level tasks only, like the board.
export async function ProjectProgress() {
  const { data } = await db().from("projects").select("id, name, tasks(status, due_on, parent_id)");
  if (!data?.length) return null;
  const today = todayIn();
  const rows = data
    .map((p) => {
      const tasks = p.tasks.filter((t) => !t.parent_id);
      const done = tasks.filter((t) => t.status === "done").length;
      const late = tasks.filter((t) => t.status !== "done" && t.due_on && t.due_on < today).length;
      return { id: p.id, name: p.name, total: tasks.length, done, late, open: tasks.length - done };
    })
    .sort((a, b) => b.late - a.late || b.open - a.open)
    .slice(0, 8); // ponytail: top 8 here, the full list lives on /projects

  return (
    <section>
      <div className="mb-3 flex items-center justify-between">
        <h2 className="h2 mb-0"><SquareKanban /> Projects</h2>
        <Link href="/projects" className="btn btn-ghost text-primary">All projects <ArrowRight /></Link>
      </div>
      <ul className="card divide-y divide-line p-0">
        {rows.map((p) => (
          <li key={p.id}>
            <Link href={`/projects/${p.id}`} className="grid gap-x-6 gap-y-2 px-5 py-3.5 transition-colors hover:bg-surface-2/60 md:grid-cols-[14rem_1fr_auto] md:items-center">
              <span className="truncate font-medium">{p.name}</span>
              <div className="h-2 overflow-hidden rounded-full bg-surface-2" role="img" aria-label={`${p.done} of ${p.total} done`}>
                <div className="h-full rounded-full bg-primary" style={{ width: `${p.total ? (p.done / p.total) * 100 : 0}%` }} />
              </div>
              <span className="flex gap-3 text-xs text-muted tabular-nums md:w-48 md:justify-end">
                <span>{p.done}/{p.total} done</span>
                {p.late > 0 ? <span className="font-medium text-red">{p.late} overdue</span> : <span>{p.open} open</span>}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
