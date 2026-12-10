import Link from "next/link";
import { notFound } from "next/navigation";
import { Activity, ArrowLeft, ArrowUpLeft, CalendarDays, Circle, CircleCheck, LayoutList, ListChecks, LogOut, MessageSquare, Plus, Save, SquareKanban, Trash2, UserPlus, X } from "lucide-react";
import { pageMe } from "@/lib/me";
import { db } from "@/lib/supabase";
import { fmtDate, fmtTime, todayIn } from "@/lib/util";
import { byPriority, PRIORITY, STATUS, type Card } from "@/lib/projects";
import { calView } from "@/lib/calendar";
import { ActionForm } from "@/components/action-form";
import { AutoForm } from "@/components/auto-form";
import { Calendar, type CalCell } from "@/components/calendar";
import { MentionInput } from "@/components/mention-input";
import { AttachInput } from "@/components/attach-input";
import { Attachment } from "@/components/attachment";
import { Avatar } from "@/components/avatar";
import { Board } from "@/components/board";
import { PersonSelect } from "@/components/person-select";
import { PageHeader } from "@/components/shell";
import { addComment, addMember, addTask, deleteComment, deleteProject, deleteTask, moveTask, removeMember, updateProject, updateTask } from "../actions";

export const metadata = { title: "Project" };

type Person = { id: string; full_name: string; avatar_url: string | null };
type Row = Card & { description: string | null; assignee_id: string | null; created_by: string | null; parent_id: string | null };
const cols = "id, title, description, status, priority, due_on, position, assignee_id, created_by, parent_id, assignee:employees!tasks_assignee_id_fkey(full_name, avatar_url)";

export default async function Project({ params, searchParams }: PageProps<"/projects/[id]">) {
  const me = await pageMe();
  const { id } = await params;
  const sp = await searchParams;
  const tab = sp.tab === "list" || sp.tab === "calendar" ? sp.tab : "board";
  const who = typeof sp.who === "string" ? sp.who : ""; // "me" | "none" | employee id
  const pri = typeof sp.pri === "string" && sp.pri in PRIORITY ? sp.pri : "";
  const cal = calView(sp, todayIn());
  // query string for links: keeps tab, filters and the calendar's place; task links add &task=
  const keep = { tab: tab === "board" ? "" : tab, who, pri, ...(tab === "calendar" && { view: String(sp.view ?? ""), at: String(sp.at ?? "") }) };
  const qs = (patch: Record<string, string> = {}) => new URLSearchParams(Object.entries({ ...keep, ...patch }).filter(([, v]) => v)).toString();
  const openId = typeof sp.task === "string" ? sp.task : null;
  const sb = db();
  const [{ data: project }, { data: members }, { data: rows }, open] = await Promise.all([
    sb.from("projects").select("id, name, description, created_by, space_id, owner:employees!projects_created_by_fkey(id, full_name, avatar_url), space:spaces(name, created_by, owner:employees!spaces_created_by_fkey(id, full_name, avatar_url), members:space_members(employee:employees(id, full_name, avatar_url)))").eq("id", id).maybeSingle(),
    sb.from("project_members").select("employee:employees(id, full_name, avatar_url)").eq("project_id", id),
    sb.from("tasks").select(cols).eq("project_id", id),
    openId
      ? Promise.all([
          sb.from("tasks").select(cols).eq("id", openId).eq("project_id", id).maybeSingle(),
          sb.from("task_comments").select("id, body, attachment_path, created_at, author_id, author:employees(full_name, avatar_url)").eq("task_id", openId).order("created_at"),
          sb.from("task_activity").select("id, kind, from_value, to_value, created_at, actor_id, actor:employees(full_name)").eq("task_id", openId).order("created_at"),
        ])
      : null,
  ]);
  if (!project) notFound(); // RLS: not mine
  // entertainment board: the space's people are the team (managed on the Spaces page), the space owner owns it too
  const space = project.space as unknown as { name: string; created_by: string | null; owner: Person | null; members: { employee: Person | null }[] } | null;
  const owns = me.role === "admin" || project.created_by === me.id || (!!space && space.created_by === me.id);
  const owner = (space ? space.owner : project.owner) as unknown as Person | null; // null when an admin made it (admins are invisible)
  const team = (space ? space.members : members ?? []).map((m) => m.employee as unknown as Person | null).filter((p): p is Person => !!p);
  const people = [...(owner ? [owner] : []), ...team]; // who tasks can be assigned to
  const all = (rows ?? []) as unknown as Row[];
  // board and list show top-level tasks; subtasks live in their parent's panel
  const tasks = all.filter((t) => !t.parent_id).map((t) => {
    const kids = all.filter((k) => k.parent_id === t.id);
    return kids.length ? { ...t, sub: [kids.filter((k) => k.status === "done").length, kids.length] as [number, number] } : t;
  });
  const today = todayIn();
  const visible = tasks.filter((t) =>
    (!who || (who === "me" ? t.assignee_id === me.id : who === "none" ? !t.assignee_id : t.assignee_id === who)) && (!pri || t.priority === pri));

  // owner picks new members from the people they manage (same scope as the RLS add policy)
  const candidates = owns && !space
    ? await (() => {
        const q = sb.from("employees").select("id, full_name").eq("active", true).in("role", ["employee", "manager", "branch_head", "hr"]).neq("id", me.id).order("full_name");
        if (me.role === "admin") return q;
        return me.role === "manager" ? q.eq("office_id", me.office_id ?? "").eq("department_id", me.department_id ?? "") : q.eq("office_id", me.office_id ?? "");
      })()
    : null;
  const addable = (candidates?.data ?? []).filter((p) => !team.some((t) => t.id === p.id));
  const assignOpts = people.map((p) => ({ id: p.id, label: p.full_name }));

  const done = tasks.filter((t) => t.status === "done").length;
  const late = tasks.filter((t) => t.status !== "done" && t.due_on && t.due_on < today).length;

  return (
    <>
      <PageHeader title={project.name} sub={project.description ?? `${tasks.length} tasks · ${done} done${late ? ` · ${late} overdue` : ""}`}>
        <Link href="/projects" className="btn btn-ghost"><ArrowLeft /> {space ? space.name : "Projects"}</Link>
        <div className="flex rounded-lg border border-line p-0.5" role="group" aria-label="View">
          {([["board", "Board", SquareKanban], ["list", "List", LayoutList], ["calendar", "Calendar", CalendarDays]] as const).map(([k, label, Icon]) => (
            <Link key={k} href={`?${new URLSearchParams(Object.entries({ tab: k === "board" ? "" : k, who, pri }).filter(([, v]) => v))}`} aria-current={tab === k ? "page" : undefined} className={`btn btn-ghost h-9 ${tab === k ? "bg-surface-2" : ""}`}><Icon /> {label}</Link>
          ))}
        </div>
      </PageHeader>

      <div className="grid items-start gap-x-10 gap-y-8 xl:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="min-w-0 space-y-6">
          <ActionForm action={addTask} success="Task added" className="flex flex-wrap items-center gap-2 rounded-2xl border border-line bg-surface p-2 pl-4 focus-within:border-text/40">
            <input type="hidden" name="project_id" value={id} />
            <label className="sr-only" htmlFor="new-task">New task</label>
            <input id="new-task" name="title" required maxLength={300} autoComplete="off" placeholder="Add a task" className="h-10 min-w-0 flex-1 basis-full bg-transparent text-[15px] outline-none placeholder:text-muted sm:basis-auto" />
            <div className="w-44"><PersonSelect name="assignee_id" empty="Unassigned" placeholder="Assignee" ariaLabel="Assignee" options={assignOpts} className="input h-10 border-transparent bg-surface-2" /></div>
            <select name="priority" defaultValue="normal" aria-label="Priority" className="input h-10 w-auto border-transparent bg-surface-2">
              {Object.entries(PRIORITY).map(([k, [label]]) => <option key={k} value={k}>{label}</option>)}
            </select>
            <input type="date" name="due_on" aria-label="Due date" className="input h-10 w-auto border-transparent bg-surface-2 text-muted" />
            <button className="btn btn-primary h-10"><Plus /> Add</button>
          </ActionForm>

          <AutoForm className="flex flex-wrap items-center gap-2 text-sm">
            {tab !== "board" && <input type="hidden" name="tab" value={tab} />}
            <select name="who" defaultValue={who} aria-label="Assignee filter" className="input h-9 w-auto">
              <option value="">Everyone</option>
              <option value="me">Assigned to me</option>
              <option value="none">Unassigned</option>
              {people.filter((p) => p.id !== me.id).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
            </select>
            <select name="pri" defaultValue={pri} aria-label="Priority filter" className="input h-9 w-auto">
              <option value="">Any priority</option>
              {Object.entries(PRIORITY).map(([k, [label]]) => <option key={k} value={k}>{label}</option>)}
            </select>
            {(who || pri) && <Link href={`?${qs({ who: "", pri: "" })}`} className="btn btn-ghost h-9"><X /> Clear</Link>}
            {(who || pri) && <span className="text-muted tabular-nums">{visible.length} of {tasks.length}</span>}
          </AutoForm>

          {tab === "list" ? (
            visible.length ? (
              <div className="card overflow-x-auto p-0">
                <table className="table">
                  <thead><tr><th>Task</th><th>Status</th><th>Priority</th><th>Assignee</th><th>Due</th></tr></thead>
                  <tbody>
                    {[...visible].sort((a, b) => Object.keys(STATUS).indexOf(a.status) - Object.keys(STATUS).indexOf(b.status) || byPriority(a, b)).map((t) => (
                      <tr key={t.id}>
                        <td><Link href={`?${qs({ task: t.id })}`} scroll={false} className="font-medium hover:underline">{t.title}</Link></td>
                        <td className="whitespace-nowrap">{STATUS[t.status]}</td>
                        <td>{t.priority === "normal" ? <span className="text-muted">Normal</span> : <span className={`badge ${PRIORITY[t.priority][1]}`}>{PRIORITY[t.priority][0]}</span>}</td>
                        <td className="whitespace-nowrap">{t.assignee?.full_name ?? <span className="text-muted">-</span>}</td>
                        <td className={`whitespace-nowrap tabular-nums ${t.status !== "done" && t.due_on && t.due_on < today ? "font-medium text-red" : ""}`}>{t.due_on ? fmtDate(t.due_on) : <span className="text-muted">-</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="empty"><LayoutList /> {tasks.length ? "No tasks match the filters." : "No tasks yet. Add the first one above."}</p>
            )
          ) : tab === "calendar" ? (
            <CalendarTab tasks={visible} today={today} cal={cal} params={Object.fromEntries(Object.entries({ tab, who, pri }).filter(([, v]) => v))} taskHref={(t) => `?${qs({ task: t })}`} />
          ) : (
            <Board tasks={visible} today={today} base={qs()} />
          )}
        </div>

        <aside className="space-y-8">
          <section>
            <h2 className="h2">Team</h2>
            <ul className="space-y-2">
              {owner && <li className="flex items-center gap-2.5 text-sm"><Avatar name={owner.full_name} src={owner.avatar_url} size="size-7 text-[11px]" /> <span className="flex-1 truncate">{owner.full_name}</span><span className="badge">Owner</span></li>}
              {team.map((p) => (
                <li key={p.id} className="group flex items-center gap-2.5 text-sm">
                  <Avatar name={p.full_name} src={p.avatar_url} size="size-7 text-[11px]" />
                  <span className="flex-1 truncate">{p.full_name}</span>
                  {!space && (owns || p.id === me.id) && (
                    <ActionForm action={removeMember} success={p.id === me.id ? "You left the project" : "Removed"} confirm={p.id === me.id ? "Leave this project?" : `Remove ${p.full_name}?`}>
                      <input type="hidden" name="project_id" value={id} />
                      <input type="hidden" name="employee_id" value={p.id} />
                      <button className="btn btn-ghost btn-icon btn-danger h-7" title={p.id === me.id ? "Leave" : "Remove"} aria-label={p.id === me.id ? "Leave project" : `Remove ${p.full_name}`}>{p.id === me.id ? <LogOut /> : <X />}</button>
                    </ActionForm>
                  )}
                </li>
              ))}
            </ul>
            {space && <p className="mt-3 text-xs text-muted">Everyone in the space. Add or remove people from Spaces.</p>}
            {owns && !space && (
              <ActionForm action={addMember} success="Member added" className="mt-3 flex gap-2">
                <input type="hidden" name="project_id" value={id} />
                <div className="min-w-0 flex-1"><PersonSelect name="employee_id" required placeholder="Add a person" ariaLabel="Add a person" options={addable.map((p) => ({ id: p.id, label: p.full_name }))} /></div>
                <button className="btn btn-icon" title="Add member" aria-label="Add member"><UserPlus /></button>
              </ActionForm>
            )}
          </section>

          {owns && (
            <details className="text-sm">
              <summary className="cursor-pointer py-1 text-muted hover:text-text">Project settings</summary>
              <ActionForm action={updateProject} keep success="Project saved" className="mt-3 space-y-3">
                <input type="hidden" name="id" value={id} />
                <label className="field">Name<input name="name" required maxLength={120} defaultValue={project.name} className="input" /></label>
                <label className="field">Description<textarea name="description" maxLength={2000} rows={3} defaultValue={project.description ?? ""} className="input" /></label>
                <button className="btn"><Save /> Save</button>
              </ActionForm>
              <ActionForm action={deleteProject} confirm="Delete this project and all its tasks? This can't be undone." className="mt-4">
                <input type="hidden" name="id" value={id} />
                <button className="btn btn-danger"><Trash2 /> Delete project</button>
              </ActionForm>
            </details>
          )}
        </aside>
      </div>

      {open?.[0].data && <TaskPanel task={open[0].data as unknown as Row} subtasks={all.filter((k) => k.parent_id === openId)} parent={all.find((p) => p.id === open[0].data!.parent_id)} projectId={id} comments={(open[1].data ?? []) as unknown as Comment[]} activity={(open[2].data ?? []) as unknown as Act[]} people={people.map((p) => p.full_name)} base={qs()} meId={me.id} canDelete={owns || open[0].data.created_by === me.id} assignOpts={assignOpts} />}
    </>
  );
}

type Comment = { id: string; body: string | null; attachment_path: string | null; created_at: string; author_id: string | null; author: { full_name: string; avatar_url: string | null } | null };

type Act = { id: string; kind: string; from_value: string | null; to_value: string | null; created_at: string; actor_id: string | null; actor: { full_name: string } | null };

const label = (map: Record<string, string | readonly string[]>, k: string | null) => { const v = k ? map[k] : null; return typeof v === "string" ? v : v?.[0] ?? k ?? ""; };
function describe(a: Act) {
  switch (a.kind) {
    case "created": return "created the task";
    case "status": return `moved it from ${label(STATUS, a.from_value)} to ${label(STATUS, a.to_value)}`;
    case "assignee": return a.to_value ? `assigned it to ${a.to_value}` : `unassigned ${a.from_value ?? "it"}`;
    case "priority": return `set priority to ${label(PRIORITY, a.to_value)}`;
    case "due": return a.to_value ? `set the due date to ${fmtDate(a.to_value)}` : "removed the due date";
    default: return `renamed it to "${a.to_value}"`;
  }
}

// Due dates on the calendar; the visible range is listed below it with links (calendar chips are plain text)
function CalendarTab({ tasks, today, cal, params, taskHref }: { tasks: Row[]; today: string; cal: ReturnType<typeof calView>; params: Record<string, string>; taskHref: (id: string) => string }) {
  const cells: Record<string, CalCell> = {};
  const inRange = tasks.filter((t) => t.due_on && t.due_on >= cal.from && t.due_on <= cal.to).sort((a, b) => a.due_on!.localeCompare(b.due_on!));
  for (const t of inRange) {
    const tone = t.status === "done" ? "green" : t.due_on! < today ? "red" : t.priority === "urgent" || t.priority === "high" ? "amber" : "blue";
    ((cells[t.due_on!] ??= {}).lines ??= []).push({ text: t.title, tone });
  }
  return (
    <div className="space-y-4">
      <Calendar view={cal.view} at={cal.at} cells={cells} today={today} params={params} legend={[["red", "Overdue"], ["amber", "High priority"], ["blue", "Open"], ["green", "Done"]]} />
      {inRange.length ? (
        <ul className="card divide-y divide-line p-0">
          {inRange.map((t) => (
            <li key={t.id}><Link href={taskHref(t.id)} scroll={false} className="flex items-center gap-3 px-4 py-2.5 text-sm hover:bg-surface-2/60">
              <span className="w-24 shrink-0 text-xs text-muted tabular-nums">{fmtDate(t.due_on!)}</span>
              <span className={`min-w-0 flex-1 truncate ${t.status === "done" ? "text-muted line-through" : ""}`}>{t.title}</span>
              <span className="text-xs text-muted">{STATUS[t.status]}</span>
            </Link></li>
          ))}
        </ul>
      ) : (
        <p className="empty"><CalendarDays /> Nothing due in this {cal.view}.</p>
      )}
    </div>
  );
}

function TaskPanel({ task: t, subtasks, parent, projectId, comments, activity, people, base, meId, canDelete, assignOpts }: {
  task: Row; subtasks: Row[]; parent?: Row; projectId: string; comments: Comment[]; activity: Act[]; people: string[]; base: string; meId: string; canDelete: boolean; assignOpts: { id: string; label: string }[];
}) {
  const close = `?${base}`;
  const open = (task: string) => `?${base ? base + "&" : ""}task=${task}`;
  // comments and activity in one timeline, oldest first
  const feed: { at: string; a?: Act; c?: Comment }[] = [...comments.map((c) => ({ at: c.created_at, c })), ...activity.map((a) => ({ at: a.created_at, a }))].sort((x, y) => x.at.localeCompare(y.at));
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/30" role="dialog" aria-modal="true" aria-label={t.title}>
      <Link href={close} scroll={false} className="flex-1" aria-label="Close task" tabIndex={-1} />
      <div className="flex h-full w-full max-w-lg flex-col overflow-y-auto border-l border-line bg-surface p-6 shadow-lg">
        <div className="mb-4 flex items-center justify-between">
          {parent ? <Link href={open(parent.id)} scroll={false} className="flex min-w-0 items-center gap-1 text-sm text-muted hover:text-text"><ArrowUpLeft className="size-4 shrink-0" /><span className="truncate">Subtask of {parent.title}</span></Link> : <span className="text-sm text-muted">Task</span>}
          <Link href={close} scroll={false} className="btn btn-icon" aria-label="Close task" title="Close"><X /></Link>
        </div>
        <ActionForm key={t.id} action={updateTask} keep success="Task saved" className="space-y-4">
          <input type="hidden" name="id" value={t.id} />
          <label className="field">Title<input name="title" required maxLength={300} defaultValue={t.title} className="input" /></label>
          <label className="field">Description<textarea name="description" maxLength={5000} rows={4} defaultValue={t.description ?? ""} className="input" /></label>
          <div className="grid grid-cols-2 gap-3">
            <label className="field">Status
              <select name="status" defaultValue={t.status} className="input">{Object.entries(STATUS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select>
            </label>
            <label className="field">Priority
              <select name="priority" defaultValue={t.priority} className="input">{Object.entries(PRIORITY).map(([k, [label]]) => <option key={k} value={k}>{label}</option>)}</select>
            </label>
            <label className="field">Assignee<PersonSelect name="assignee_id" empty="Unassigned" defaultValue={t.assignee_id} options={assignOpts} /></label>
            <label className="field">Due<input type="date" name="due_on" defaultValue={t.due_on ?? ""} className="input" /></label>
          </div>
          <div className="flex justify-end"><button className="btn btn-primary"><Save /> Save</button></div>
        </ActionForm>
        {canDelete && (
          <ActionForm action={deleteTask} success="Task deleted" confirm="Delete this task?" className="mt-2">
            <input type="hidden" name="id" value={t.id} />
            <button className="btn btn-ghost btn-danger"><Trash2 /> Delete task</button>
          </ActionForm>
        )}

        {!t.parent_id && (
          <section className="mt-8 border-t border-line pt-6">
            <h3 className="h2"><ListChecks /> Subtasks {!!subtasks.length && <span className="font-normal text-muted tabular-nums">{subtasks.filter((k) => k.status === "done").length}/{subtasks.length}</span>}</h3>
            <ul className="divide-y divide-line/60">
              {subtasks.map((k) => (
                <li key={k.id} className="flex items-center gap-2.5 py-2">
                  <ActionForm action={moveTask.bind(null, k.id, k.status === "done" ? "todo" : "done")} keep success={false}>
                    <button className="grid size-6 cursor-pointer place-items-center rounded-full text-muted hover:text-text" title={k.status === "done" ? "Reopen" : "Mark done"} aria-label={`${k.status === "done" ? "Reopen" : "Complete"}: ${k.title}`}>
                      {k.status === "done" ? <CircleCheck className="size-5 text-green" /> : <Circle className="size-5" />}
                    </button>
                  </ActionForm>
                  <Link href={open(k.id)} scroll={false} className={`min-w-0 flex-1 truncate text-sm hover:underline ${k.status === "done" ? "text-muted line-through" : ""}`}>{k.title}</Link>
                  {k.assignee && <span title={k.assignee.full_name}><Avatar name={k.assignee.full_name} src={k.assignee.avatar_url} size="size-6 text-[10px]" /></span>}
                  {k.due_on && <span className="text-xs text-muted tabular-nums">{fmtDate(k.due_on)}</span>}
                </li>
              ))}
            </ul>
            <ActionForm action={addTask} success={false} className="mt-2 flex gap-2">
              <input type="hidden" name="project_id" value={projectId} />
              <input type="hidden" name="parent_id" value={t.id} />
              <input name="title" required maxLength={300} autoComplete="off" placeholder="Add a subtask" aria-label="Add a subtask" className="input flex-1" />
              <button className="btn btn-icon" title="Add subtask" aria-label="Add subtask"><Plus /></button>
            </ActionForm>
          </section>
        )}

        <section className="mt-8 border-t border-line pt-6">
          <h3 className="h2"><Activity /> Activity</h3>
          <ul className="space-y-4">
            {feed.map(({ a, c }) => a ? (
              <li key={a.id} className="flex gap-3 text-xs text-muted">
                <span className="grid size-7 shrink-0 place-items-center"><span className="size-1.5 rounded-full bg-muted/60" /></span>
                <p className="min-w-0 flex-1 pt-1.5"><span className="font-medium text-text">{a.actor?.full_name ?? (a.actor_id ? "An admin" : "Someone")}</span> {describe(a)} · {fmtDate(a.created_at.slice(0, 10))} {fmtTime(a.created_at)}</p>
              </li>
            ) : c && (
              <li key={c.id} className="group flex gap-3">
                <Avatar name={c.author?.full_name ?? "?"} src={c.author?.avatar_url} size="size-7 text-[11px]" />
                <div className="min-w-0 flex-1">
                  <p className="text-xs text-muted"><span className="font-medium text-text">{c.author?.full_name ?? "Former member"}</span> · {fmtDate(c.created_at.slice(0, 10))} {fmtTime(c.created_at)}</p>
                  {c.body && <p className="text-sm whitespace-pre-wrap break-words">{c.body}</p>}
                  {c.attachment_path && <div className="text-sm"><Attachment id={c.id} path={c.attachment_path} kind="task" chip="bg-surface-2" /></div>}
                </div>
                {c.author_id === meId && (
                  <ActionForm action={deleteComment} success="Comment deleted">
                    <input type="hidden" name="id" value={c.id} />
                    <button className="btn btn-ghost btn-icon btn-danger h-7 md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100" title="Delete" aria-label="Delete comment"><Trash2 /></button>
                  </ActionForm>
                )}
              </li>
            ))}
            {!feed.length && <li className="text-sm text-muted">No activity yet.</li>}
          </ul>
          <ActionForm action={addComment} success={false} className="mt-4 space-y-2">
            <input type="hidden" name="task_id" value={t.id} />
            <MentionInput name="body" people={people} maxLength={4000} autoComplete="off" placeholder="Write a comment, @ to mention" aria-label="Write a comment" className="input" />
            <div className="flex items-center justify-between gap-2"><div className="flex items-center gap-2"><AttachInput name="attachment_path" /></div><button className="btn"><MessageSquare /> Comment</button></div>
          </ActionForm>
        </section>
      </div>
    </div>
  );
}
