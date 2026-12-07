import Link from "next/link";
import { FolderPlus, SquareKanban } from "lucide-react";
import { pageMe } from "@/lib/me";
import { db } from "@/lib/supabase";
import { fmtDate, todayIn } from "@/lib/util";
import { byPriority, PRIORITY, STATUS, type Card } from "@/lib/projects";
import { ActionForm } from "@/components/action-form";
import { PageHeader } from "@/components/shell";
import { createProject } from "./actions";

export const metadata = { title: "Projects" };

export default async function Projects() {
  const me = await pageMe();
  const sb = db();
  // RLS: projects I own or am a member of (admins: all)
  const [{ data: projects }, { data: mine }] = await Promise.all([
    sb.from("projects").select("id, name, description, tasks(status)").order("created_at", { ascending: false }),
    sb.from("tasks").select("id, title, status, priority, due_on, project_id, project:projects(name)").eq("assignee_id", me.id).neq("status", "done"),
  ]);
  const today = todayIn();
  const tasks = ((mine ?? []) as unknown as (Card & { project_id: string; project: { name: string } })[]).sort(byPriority);

  return (
    <>
      <PageHeader title="Projects" sub={tasks.length ? `${tasks.length} open task${tasks.length > 1 ? "s" : ""} assigned to you` : "Nothing assigned to you"} />
      <div className="grid items-start gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="space-y-10">
          <section>
            <h2 className="h2">My tasks</h2>
            {tasks.length ? (
              <ul className="divide-y divide-line/60">
                {tasks.map((t) => (
                  <li key={t.id}>
                    <Link href={`/projects/${t.project_id}?task=${t.id}`} className="flex items-center gap-3 py-2.5 hover:text-text">
                      <div className="min-w-0 flex-1">
                        <p className="text-[15px] leading-snug break-words">{t.title}</p>
                        <p className="text-xs text-muted">{t.project.name} · {STATUS[t.status]}</p>
                      </div>
                      {t.priority !== "normal" && <span className={`badge ${PRIORITY[t.priority][1]}`}>{PRIORITY[t.priority][0]}</span>}
                      {t.due_on && <span className={`shrink-0 text-xs tabular-nums ${t.due_on < today ? "font-medium text-red" : t.due_on === today ? "font-medium text-amber" : "text-muted"}`}>{fmtDate(t.due_on)}</span>}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="empty"><SquareKanban /> No open tasks assigned to you.</p>
            )}
          </section>

          <section>
            <h2 className="h2">All projects</h2>
            {projects?.length ? (
              <div className="grid gap-4 sm:grid-cols-2">
                {projects.map((p) => {
                  const total = p.tasks.length;
                  const closed = p.tasks.filter((t) => t.status === "done").length;
                  return (
                    <Link key={p.id} href={`/projects/${p.id}`} className="card card-link">
                      <p className="font-semibold">{p.name}</p>
                      {p.description && <p className="mt-1 line-clamp-2 text-sm text-muted">{p.description}</p>}
                      <div className="mt-3 h-1.5 rounded-full bg-line"><div className="h-full rounded-full bg-primary" style={{ width: `${total ? (closed / total) * 100 : 0}%` }} /></div>
                      <p className="mt-1.5 text-xs text-muted tabular-nums">{closed} / {total} done</p>
                    </Link>
                  );
                })}
              </div>
            ) : (
              <p className="empty"><SquareKanban /> {me.role === "employee" ? "You haven't been added to a project yet." : "No projects yet. Create the first one."}</p>
            )}
          </section>
        </div>

        {me.role !== "employee" && (
          <aside className="lg:sticky lg:top-6">
            <h2 className="h2">New project</h2>
            <ActionForm action={createProject} success="Project created" className="space-y-4 rounded-2xl border border-line bg-surface p-5">
              <label className="field">Name<input name="name" required maxLength={120} placeholder="Website relaunch" className="input" /></label>
              <label className="field">Description<textarea name="description" maxLength={2000} rows={3} className="input" /></label>
              <button className="btn btn-primary w-full"><FolderPlus /> Create project</button>
            </ActionForm>
          </aside>
        )}
      </div>
    </>
  );
}
