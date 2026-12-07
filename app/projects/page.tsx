import Link from "next/link";
import { FolderPlus, Plus, SquareKanban } from "lucide-react";
import { pageMe } from "@/lib/me";
import { db } from "@/lib/supabase";
import { fmtDate, todayIn } from "@/lib/util";
import { byPriority, PRIORITY, STATUS, type Card } from "@/lib/projects";
import { ActionForm } from "@/components/action-form";
import { PageHeader } from "@/components/shell";
import { createProject } from "./actions";

export const metadata = { title: "Projects" };

type MyTask = Card & { project_id: string; project: { name: string } };

export default async function Projects() {
  const me = await pageMe();
  const sb = db();
  // RLS: projects I own or am a member of (admins: all)
  const [{ data: projects }, { data: mine }] = await Promise.all([
    sb.from("projects").select("id, name, description, tasks(status, due_on, parent_id)").order("created_at", { ascending: false }),
    sb.from("tasks").select("id, title, status, priority, due_on, project_id, project:projects(name)").eq("assignee_id", me.id).neq("status", "done"),
  ]);
  const today = todayIn();
  const tasks = ((mine ?? []) as unknown as MyTask[]).sort(byPriority);
  const groups: [string, MyTask[], string][] = [
    ["Overdue", tasks.filter((t) => t.due_on && t.due_on < today), "text-red"],
    ["Due today", tasks.filter((t) => t.due_on === today), "text-amber"],
    ["Upcoming", tasks.filter((t) => t.due_on && t.due_on > today), ""],
    ["No due date", tasks.filter((t) => !t.due_on), ""],
  ];

  // Top-level tasks only, like the board and the overview card
  const cards = (projects ?? []).map((p) => {
    const top = p.tasks.filter((t) => !t.parent_id);
    const done = top.filter((t) => t.status === "done").length;
    const late = top.filter((t) => t.status !== "done" && t.due_on && t.due_on < today).length;
    return { ...p, total: top.length, done, open: top.length - done, late };
  });

  return (
    <>
      <PageHeader
        title="Projects"
        sub={`${cards.length} project${cards.length === 1 ? "" : "s"} · ${tasks.length ? `${tasks.length} open task${tasks.length > 1 ? "s" : ""} assigned to you` : "nothing assigned to you"}`}
      >
        {me.role !== "employee" && (
          <details className="group relative">
            <summary className="btn btn-primary list-none [&::-webkit-details-marker]:hidden"><Plus /> New project</summary>
            <ActionForm action={createProject} success="Project created" className="absolute right-0 z-20 mt-2 w-[min(22rem,calc(100vw-2rem))] space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-lg">
              <label className="field">Name<input name="name" required maxLength={120} placeholder="Website relaunch" className="input" autoFocus /></label>
              <label className="field">Description<textarea name="description" maxLength={2000} rows={3} className="input" /></label>
              <button className="btn btn-primary w-full"><FolderPlus /> Create project</button>
            </ActionForm>
          </details>
        )}
      </PageHeader>

      <div className="grid items-start gap-x-10 gap-y-10 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <section className="order-2 lg:order-1">
          <h2 className="h2"><SquareKanban /> All projects</h2>
          {cards.length ? (
            <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-3">
              {cards.map((p) => (
                <Link key={p.id} href={`/projects/${p.id}`} className="card card-link flex flex-col">
                  <div className="flex items-start justify-between gap-3">
                    <p className="min-w-0 font-semibold break-words">{p.name}</p>
                    {p.late > 0 && <span className="badge badge-red shrink-0">{p.late} overdue</span>}
                  </div>
                  <p className="mt-1 line-clamp-2 min-h-10 text-sm text-muted">{p.description || "No description"}</p>
                  <div className="mt-auto pt-4">
                    <div className="h-1.5 rounded-full bg-line" role="img" aria-label={`${p.done} of ${p.total} done`}>
                      <div className="h-full rounded-full bg-primary" style={{ width: `${p.total ? (p.done / p.total) * 100 : 0}%` }} />
                    </div>
                    <div className="mt-2 flex justify-between text-xs text-muted tabular-nums">
                      <span>{p.done} / {p.total} done</span>
                      <span>{p.total ? `${Math.round((p.done / p.total) * 100)}%` : "No tasks"}</span>
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          ) : (
            <p className="empty"><SquareKanban /> {me.role === "employee" ? "You haven't been added to a project yet." : "No projects yet. Create the first one."}</p>
          )}
        </section>

        <aside className="order-1 lg:sticky lg:top-6 lg:order-2">
          <h2 className="h2">My tasks</h2>
          {tasks.length ? (
            <div className="card space-y-5">
              {groups.filter(([, g]) => g.length).map(([name, g, tone]) => (
                <div key={name}>
                  <p className={`mb-1 text-xs font-medium ${tone || "text-muted"}`}>{name} · {g.length}</p>
                  <ul className="divide-y divide-line/60">
                    {g.map((t) => (
                      <li key={t.id}>
                        <Link href={`/projects/${t.project_id}?task=${t.id}`} className="flex items-start gap-3 py-2 hover:text-text">
                          <div className="min-w-0 flex-1">
                            <p className="text-sm leading-snug break-words">{t.title}</p>
                            <p className="text-xs text-muted">{t.project.name} · {STATUS[t.status]}{t.due_on && ` · ${fmtDate(t.due_on)}`}</p>
                          </div>
                          {t.priority !== "normal" && <span className={`badge shrink-0 ${PRIORITY[t.priority][1]}`}>{PRIORITY[t.priority][0]}</span>}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          ) : (
            <p className="empty"><SquareKanban /> No open tasks assigned to you.</p>
          )}
        </aside>
      </div>
    </>
  );
}
