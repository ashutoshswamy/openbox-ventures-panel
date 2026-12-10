import Link from "next/link";
import { Activity, ArrowUpLeft, CalendarDays, CalendarRange, ChevronLeft, ChevronRight, Circle, CircleCheck, Eye, EyeOff, LayoutList, ListChecks, ListTodo, MessageSquare, Plus, SquareKanban, Tag, Trash2, Users, X } from "lucide-react";
import type { Assigned } from "@/lib/me";
import { db } from "@/lib/supabase";
import { fmtDate, fmtTime, todayIn } from "@/lib/util";
import { byPriority, PRIORITY, statusName, tagTone, type Card, type Column } from "@/lib/projects";
import { calView, isoDow, shiftDay, validDay } from "@/lib/calendar";
import { ActionForm } from "@/components/action-form";
import { AutoForm } from "@/components/auto-form";
import { Calendar, type CalCell } from "@/components/calendar";
import { MentionInput } from "@/components/mention-input";
import { AttachInput } from "@/components/attach-input";
import { Attachment } from "@/components/attachment";
import { Avatar } from "@/components/avatar";
import { Board } from "@/components/board";
import { PersonSelect } from "@/components/person-select";
import { SaveBar } from "@/components/save-bar";
import { addCheckItem, addComment, addTag, addTask, assign, deleteCheckItem, deleteComment, deleteTask, moveTask, removeTag, setWatching, toggleCheckItem, unassign, updateTask } from "./actions";

// Board / list / calendar of tasks with filters, quick add and the task panel. Shared by a project (one board) and a
// space (every board in it: tasks carry their board's name, quick add picks the board, a board filter appears).

export type Person = { id: string; full_name: string; avatar_url: string | null };
export type Row = Card & { description: string | null; created_by: string | null; parent_id: string | null; project_id: string; tags: string[] };
export const taskCols = "id, title, description, status, priority, start_on, due_on, position, created_by, parent_id, project_id, assignees:task_assignees(employee:employees(id, full_name, avatar_url)), tags:task_tags(tag), checklist:task_checklist(done)";
// supabase rows (embedded join tables) → Row
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const toRows = (data: any[] | null): Row[] => (data ?? []).map(({ assignees, tags, checklist, ...t }) => ({
  ...t,
  assignees: (assignees ?? []).map((a: { employee: Person | null }) => a.employee).filter(Boolean).sort((a: Person, b: Person) => a.full_name.localeCompare(b.full_name)),
  tags: (tags ?? []).map((g: { tag: string }) => g.tag).sort(),
  check: checklist?.length ? [checklist.filter((c: { done: boolean }) => c.done).length, checklist.length] : undefined,
}));

type Sp = Record<string, string | string[] | undefined>;
type Boards = { id: string; name: string }[];

export function viewTab(sp: Sp) {
  return sp.tab === "list" || sp.tab === "calendar" || sp.tab === "timeline" ? sp.tab : "board";
}

export function ViewTabs({ sp }: { sp: Sp }) {
  const tab = viewTab(sp);
  const keep = (k: string) => Object.entries({ tab: k === "board" ? "" : k, who: String(sp.who ?? ""), pri: String(sp.pri ?? ""), b: String(sp.b ?? ""), tag: String(sp.tag ?? "") }).filter(([, v]) => v);
  return (
    <div className="flex rounded-lg border border-line p-0.5" role="group" aria-label="View">
      {([["board", "Board", SquareKanban], ["list", "List", LayoutList], ["calendar", "Calendar", CalendarDays], ["timeline", "Timeline", CalendarRange]] as const).map(([k, label, Icon]) => (
        <Link key={k} href={`?${new URLSearchParams(keep(k))}`} aria-current={tab === k ? "page" : undefined} className={`btn btn-ghost h-9 ${tab === k ? "bg-surface-2" : ""}`}><Icon /> {label}</Link>
      ))}
    </div>
  );
}

export async function TaskViews({ me, sp, rows, columns, people, owns, boards, spaceId }: {
  me: Assigned; sp: Sp; rows: Row[]; columns: Column[]; people: Person[]; owns: boolean;
  boards: Boards; // one = a project; several = a space
  spaceId?: string; // space boards: columns are editable on the board
}) {
  const tab = viewTab(sp);
  const who = typeof sp.who === "string" ? sp.who : ""; // "me" | "none" | employee id
  const pri = typeof sp.pri === "string" && sp.pri in PRIORITY ? sp.pri : "";
  const multi = boards.length > 1;
  const b = multi && typeof sp.b === "string" ? sp.b : "";
  const tag = typeof sp.tag === "string" ? sp.tag : "";
  const cal = calView(sp, todayIn());
  // query string for links: keeps tab, filters and the calendar's place; task links add &task=
  const keep = { tab: tab === "board" ? "" : tab, who, pri, b, tag, ...(tab === "calendar" && { view: String(sp.view ?? ""), at: String(sp.at ?? "") }), ...(tab === "timeline" && { from: String(sp.from ?? "") }) };
  const qs = (patch: Record<string, string> = {}) => new URLSearchParams(Object.entries({ ...keep, ...patch }).filter(([, v]) => v)).toString();
  const openId = typeof sp.task === "string" && rows.some((r) => r.id === sp.task) ? sp.task : null; // only tasks on this page
  const boardName = new Map(boards.map((x) => [x.id, x.name]));

  // board and list show top-level tasks; subtasks live in their parent's panel
  const tasks = rows.filter((t) => !t.parent_id).map((t) => {
    const kids = rows.filter((k) => k.parent_id === t.id);
    const withBoard = multi ? { ...t, board: boardName.get(t.project_id) } : t;
    return kids.length ? { ...withBoard, sub: [kids.filter((k) => k.status === "done").length, kids.length] as [number, number] } : withBoard;
  });
  const today = todayIn();
  const visible = tasks.filter((t) =>
    (!who || (who === "me" ? t.assignees.some((a) => a.id === me.id) : who === "none" ? !t.assignees.length : t.assignees.some((a) => a.id === who)))
    && (!pri || t.priority === pri) && (!b || t.project_id === b) && (!tag || t.tags.includes(tag)));
  const allTags = [...new Set(rows.flatMap((t) => t.tags))].sort();
  const assignOpts = people.map((p) => ({ id: p.id, label: p.full_name }));
  const order = columns.map((c) => c.key);

  const sb = db();
  const open = openId
    ? await Promise.all([
        sb.from("task_comments").select("id, body, attachment_path, created_at, author_id, author:employees(full_name, avatar_url)").eq("task_id", openId).order("created_at"),
        sb.from("task_activity").select("id, kind, from_value, to_value, created_at, actor_id, actor:employees(full_name)").eq("task_id", openId).order("created_at"),
        sb.from("task_watchers").select("employee:employees(id, full_name, avatar_url)").eq("task_id", openId),
        sb.from("task_checklist").select("id, body, done").eq("task_id", openId).order("position"),
      ])
    : null;
  const openTask = openId ? rows.find((r) => r.id === openId)! : null;

  return (
    <>
      <div className="min-w-0 space-y-6">
        {boards.length > 0 && (
          <ActionForm action={addTask} success="Task added" className="flex flex-wrap items-center gap-2 rounded-2xl border border-line bg-surface p-2 pl-4 focus-within:border-text/40">
            {multi ? null : <input type="hidden" name="project_id" value={boards[0].id} />}
            <label className="sr-only" htmlFor="new-task">New task</label>
            <input id="new-task" name="title" required maxLength={300} autoComplete="off" placeholder="Add a task" className="h-10 min-w-0 flex-1 basis-full bg-transparent text-[15px] outline-none placeholder:text-muted sm:basis-auto" />
            {multi && (
              <select name="project_id" required defaultValue={b || boards[0].id} aria-label="Board" className="input h-10 w-auto border-transparent bg-surface-2">
                {boards.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            )}
            <div className="w-44"><PersonSelect name="assignee_id" empty="Unassigned" placeholder="Assignee" ariaLabel="Assignee" options={assignOpts} className="input h-10 border-transparent bg-surface-2" /></div>
            <select name="priority" defaultValue="normal" aria-label="Priority" className="input h-10 w-auto border-transparent bg-surface-2">
              {Object.entries(PRIORITY).map(([k, [label]]) => <option key={k} value={k}>{label}</option>)}
            </select>
            <input type="date" name="due_on" aria-label="Due date" className="input h-10 w-auto border-transparent bg-surface-2 text-muted" />
            <button className="btn btn-primary h-10"><Plus /> Add</button>
          </ActionForm>
        )}

        <AutoForm className="flex flex-wrap items-center gap-2 text-sm">
          {tab !== "board" && <input type="hidden" name="tab" value={tab} />}
          {multi && (
            <select name="b" defaultValue={b} aria-label="Board filter" className="input h-9 w-auto">
              <option value="">All boards</option>
              {boards.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          )}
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
          {allTags.length > 0 && (
            <select name="tag" defaultValue={tag} aria-label="Tag filter" className="input h-9 w-auto">
              <option value="">Any tag</option>
              {allTags.map((g) => <option key={g} value={g}>{g}</option>)}
            </select>
          )}
          {(who || pri || b || tag) && <Link href={`?${qs({ who: "", pri: "", b: "", tag: "" })}`} className="btn btn-ghost h-9"><X /> Clear</Link>}
          {(who || pri || b || tag) && <span className="text-muted tabular-nums">{visible.length} of {tasks.length}</span>}
        </AutoForm>

        {tab === "list" ? (
          visible.length ? (
            <div className="card overflow-x-auto p-0">
              <table className="table">
                <thead><tr><th>Task</th>{multi && <th>Board</th>}<th>Status</th><th>Priority</th><th>Assignees</th><th>Tags</th><th>Dates</th></tr></thead>
                <tbody>
                  {[...visible].sort((x, y) => order.indexOf(x.status) - order.indexOf(y.status) || byPriority(x, y)).map((t) => (
                    <tr key={t.id}>
                      <td><Link href={`?${qs({ task: t.id })}`} scroll={false} className="font-medium hover:underline">{t.title}</Link></td>
                      {multi && <td className="whitespace-nowrap text-muted">{t.board}</td>}
                      <td className="whitespace-nowrap">{statusName(columns, t.status)}</td>
                      <td>{t.priority === "normal" ? <span className="text-muted">Normal</span> : <span className={`badge ${PRIORITY[t.priority][1]}`}>{PRIORITY[t.priority][0]}</span>}</td>
                      <td>{t.assignees.length ? t.assignees.map((a) => a.full_name).join(", ") : <span className="text-muted">-</span>}</td>
                      <td><div className="flex flex-wrap gap-1">{t.tags.map((g) => <span key={g} className={`badge ${tagTone(g)}`}>{g}</span>)}</div></td>
                      <td className={`whitespace-nowrap tabular-nums ${t.status !== "done" && t.due_on && t.due_on < today ? "font-medium text-red" : ""}`}>{t.start_on && `${fmtDate(t.start_on)} – `}{t.due_on ? fmtDate(t.due_on) : t.start_on ? "" : <span className="text-muted">-</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="empty"><LayoutList /> {tasks.length ? "No tasks match the filters." : "No tasks yet. Add the first one above."}</p>
          )
        ) : tab === "timeline" ? (
          <Timeline tasks={visible} today={today} from={typeof sp.from === "string" ? sp.from : ""} qs={qs} />
        ) : tab === "calendar" ? (
          <CalendarTab tasks={visible} today={today} cal={cal} columns={columns} params={Object.fromEntries(Object.entries({ tab, who, pri, b, tag }).filter(([, v]) => v))} taskHref={(t) => `?${qs({ task: t })}`} />
        ) : (
          <Board tasks={visible} today={today} base={qs()} columns={columns} spaceId={spaceId} />
        )}
      </div>

      {openTask && open && (
        <TaskPanel task={openTask} subtasks={rows.filter((k) => k.parent_id === openId)} parent={rows.find((p) => p.id === openTask.parent_id)}
          board={multi ? boardName.get(openTask.project_id) : undefined} columns={columns}
          comments={(open[0].data ?? []) as unknown as Comment[]} activity={(open[1].data ?? []) as unknown as Act[]} people={people.map((p) => p.full_name)}
          watchers={(open[2].data ?? []).map((w) => w.employee as unknown as Person | null).filter((p): p is Person => !!p)}
          checklist={(open[3].data ?? []) as Check[]} tagOptions={allTags}
          base={qs()} meId={me.id} canDelete={owns || openTask.created_by === me.id} assignOpts={assignOpts} />
      )}
    </>
  );
}

type Comment = { id: string; body: string | null; attachment_path: string | null; created_at: string; author_id: string | null; author: { full_name: string; avatar_url: string | null } | null };

type Act = { id: string; kind: string; from_value: string | null; to_value: string | null; created_at: string; actor_id: string | null; actor: { full_name: string } | null };

function describe(a: Act, columns: Column[]) {
  switch (a.kind) {
    case "created": return "created the task";
    case "status": return `moved it from ${statusName(columns, a.from_value ?? "")} to ${statusName(columns, a.to_value ?? "")}`;
    case "assignee": return a.to_value ? `assigned it to ${a.to_value}` : `unassigned ${a.from_value ?? "it"}`;
    case "priority": return `set priority to ${a.to_value && a.to_value in PRIORITY ? PRIORITY[a.to_value as keyof typeof PRIORITY][0] : a.to_value}`;
    case "due": return a.to_value ? `set the due date to ${fmtDate(a.to_value)}` : "removed the due date";
    case "start": return a.to_value ? `set the start date to ${fmtDate(a.to_value)}` : "removed the start date";
    default: return `renamed it to "${a.to_value}"`;
  }
}

// Due dates on the calendar; the visible range is listed below it with links (calendar chips are plain text)
function CalendarTab({ tasks, today, cal, columns, params, taskHref }: { tasks: Row[]; today: string; cal: ReturnType<typeof calView>; columns: Column[]; params: Record<string, string>; taskHref: (id: string) => string }) {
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
              {t.board && <span className="hidden text-xs text-muted sm:inline">{t.board}</span>}
              <span className="text-xs text-muted">{statusName(columns, t.status)}</span>
            </Link></li>
          ))}
        </ul>
      ) : (
        <p className="empty"><CalendarDays /> Nothing due in this {cal.view}.</p>
      )}
    </div>
  );
}

type Check = { id: string; body: string; done: boolean };

function TaskPanel({ task: t, subtasks, parent, board, columns, comments, activity, people, watchers, checklist, tagOptions, base, meId, canDelete, assignOpts }: {
  task: Row; subtasks: Row[]; parent?: Row; board?: string; columns: Column[]; comments: Comment[]; activity: Act[]; people: string[];
  watchers: Person[]; checklist: Check[]; tagOptions: string[]; base: string; meId: string; canDelete: boolean; assignOpts: { id: string; label: string }[];
}) {
  const watching = watchers.some((w) => w.id === meId);
  const close = `?${base}`;
  const open = (task: string) => `?${base ? base + "&" : ""}task=${task}`;
  // comments and activity in one timeline, oldest first
  const feed: { at: string; a?: Act; c?: Comment }[] = [...comments.map((c) => ({ at: c.created_at, c })), ...activity.map((a) => ({ at: a.created_at, a }))].sort((x, y) => x.at.localeCompare(y.at));
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/30" role="dialog" aria-modal="true" aria-label={t.title}>
      <Link href={close} scroll={false} className="flex-1" aria-label="Close task" tabIndex={-1} />
      <div className="flex h-full w-full max-w-lg flex-col overflow-y-auto border-l border-line bg-surface p-6 shadow-lg">
        <div className="mb-4 flex items-center justify-between">
          {parent ? <Link href={open(parent.id)} scroll={false} className="flex min-w-0 items-center gap-1 text-sm text-muted hover:text-text"><ArrowUpLeft className="size-4 shrink-0" /><span className="truncate">Subtask of {parent.title}</span></Link> : <span className="text-sm text-muted">{board ? `Task · ${board}` : "Task"}</span>}
          <Link href={close} scroll={false} className="btn btn-icon" aria-label="Close task" title="Close"><X /></Link>
        </div>
        <ActionForm key={t.id} action={updateTask} keep success="Task saved" className="space-y-4">
          <input type="hidden" name="id" value={t.id} />
          <label className="field">Title<input name="title" required maxLength={300} defaultValue={t.title} className="input" /></label>
          <label className="field">Description<textarea name="description" maxLength={5000} rows={4} defaultValue={t.description ?? ""} className="input" /></label>
          <div className="grid grid-cols-2 gap-3">
            <label className="field">Status
              <select name="status" defaultValue={t.status} className="input">{columns.map((c) => <option key={c.key} value={c.key}>{c.name}</option>)}</select>
            </label>
            <label className="field">Priority
              <select name="priority" defaultValue={t.priority} className="input">{Object.entries(PRIORITY).map(([k, [label]]) => <option key={k} value={k}>{label}</option>)}</select>
            </label>
            <label className="field">Start<input type="date" name="start_on" defaultValue={t.start_on ?? ""} className="input" /></label>
            <label className="field">Due<input type="date" name="due_on" defaultValue={t.due_on ?? ""} className="input" /></label>
          </div>
          <SaveBar />
        </ActionForm>

        <section className="mt-6 space-y-5">
          <div>
            <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold"><Users className="size-4" /> Assignees</h3>
            <ul className="flex flex-wrap gap-1.5">
              {t.assignees.map((a) => (
                <li key={a.id} className="flex items-center gap-1.5 rounded-full border border-line py-0.5 pr-1 pl-0.5 text-sm">
                  <Avatar name={a.full_name} src={a.avatar_url} size="size-6 text-[10px]" /> {a.full_name}
                  <ActionForm action={unassign.bind(null, t.id, a.id)} success={false}>
                    <button className="grid size-5 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-text" title="Unassign" aria-label={`Unassign ${a.full_name}`}><X className="size-3.5" /></button>
                  </ActionForm>
                </li>
              ))}
            </ul>
            <ActionForm action={assign} success={false} className="mt-2">
              <input type="hidden" name="task_id" value={t.id} />
              <PersonSelect key={t.assignees.length} name="employee_id" placeholder="Assign someone" ariaLabel="Assign someone" submitOnPick
                options={assignOpts.filter((o) => !t.assignees.some((a) => a.id === o.id))} />
            </ActionForm>
          </div>

          <div>
            <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold"><Tag className="size-4" /> Tags</h3>
            <div className="flex flex-wrap items-center gap-1.5">
              {t.tags.map((g) => (
                <span key={g} className={`badge gap-1 ${tagTone(g)}`}>{g}
                  <ActionForm action={removeTag.bind(null, t.id, g)} success={false} className="inline-flex">
                    <button className="opacity-60 hover:opacity-100" title="Remove tag" aria-label={`Remove tag ${g}`}><X className="size-3" /></button>
                  </ActionForm>
                </span>
              ))}
              <ActionForm action={addTag} success={false} className="inline-flex">
                <input type="hidden" name="task_id" value={t.id} />
                <input name="tag" required maxLength={30} list={`tags-${t.id}`} placeholder="Add tag" aria-label="Add tag" autoComplete="off" className="input h-7 w-28 text-xs" />
                <datalist id={`tags-${t.id}`}>{tagOptions.filter((g) => !t.tags.includes(g)).map((g) => <option key={g} value={g} />)}</datalist>
              </ActionForm>
            </div>
          </div>

          <div>
            <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold"><Eye className="size-4" /> Watchers</h3>
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex -space-x-1.5">{watchers.map((w) => <span key={w.id} title={w.full_name}><Avatar name={w.full_name} src={w.avatar_url} size="size-6 text-[10px] ring-2 ring-surface" /></span>)}</span>
              <span className="text-xs text-muted">{watchers.length ? `${watchers.length} watching` : "Nobody is watching yet"}</span>
              <ActionForm action={setWatching.bind(null, t.id, !watching)} success={watching ? "You stopped watching" : "You'll hear about moves and comments"} className="ml-auto">
                <button className="btn btn-ghost h-8">{watching ? <><EyeOff /> Stop watching</> : <><Eye /> Watch</>}</button>
              </ActionForm>
            </div>
          </div>
        </section>
        {canDelete && (
          <ActionForm action={deleteTask} success="Task deleted" confirm="Delete this task?" className="mt-2">
            <input type="hidden" name="id" value={t.id} />
            <button className="btn btn-ghost btn-danger"><Trash2 /> Delete task</button>
          </ActionForm>
        )}

        <section className="mt-8 border-t border-line pt-6">
          <h3 className="h2"><ListTodo /> Checklist {!!checklist.length && <span className="font-normal text-muted tabular-nums">{checklist.filter((c) => c.done).length}/{checklist.length}</span>}</h3>
          <ul className="divide-y divide-line/60">
            {checklist.map((c) => (
              <li key={c.id} className="group flex items-center gap-2.5 py-1.5">
                <ActionForm action={toggleCheckItem.bind(null, c.id, !c.done)} keep success={false}>
                  <button className="grid size-6 cursor-pointer place-items-center rounded text-muted hover:text-text" role="checkbox" aria-checked={c.done} aria-label={c.body}>
                    {c.done ? <CircleCheck className="size-5 text-green" /> : <Circle className="size-5" />}
                  </button>
                </ActionForm>
                <span className={`min-w-0 flex-1 text-sm break-words ${c.done ? "text-muted line-through" : ""}`}>{c.body}</span>
                <ActionForm action={deleteCheckItem.bind(null, c.id)} success={false}>
                  <button className="btn btn-ghost btn-icon btn-danger h-7 md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100" title="Delete" aria-label={`Delete ${c.body}`}><Trash2 /></button>
                </ActionForm>
              </li>
            ))}
          </ul>
          <ActionForm action={addCheckItem} success={false} className="mt-2 flex gap-2">
            <input type="hidden" name="task_id" value={t.id} />
            <input name="body" required maxLength={300} autoComplete="off" placeholder="Add an item" aria-label="Add a checklist item" className="input flex-1" />
            <button className="btn btn-icon" title="Add item" aria-label="Add item"><Plus /></button>
          </ActionForm>
        </section>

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
                  {k.assignees[0] && <span title={k.assignees.map((a) => a.full_name).join(", ")}><Avatar name={k.assignees[0].full_name} src={k.assignees[0].avatar_url} size="size-6 text-[10px]" /></span>}
                  {k.due_on && <span className="text-xs text-muted tabular-nums">{fmtDate(k.due_on)}</span>}
                </li>
              ))}
            </ul>
            <ActionForm action={addTask} success={false} className="mt-2 flex gap-2">
              <input type="hidden" name="project_id" value={t.project_id} />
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
                <p className="min-w-0 flex-1 pt-1.5"><span className="font-medium text-text">{a.actor?.full_name ?? (a.actor_id ? "An admin" : "Someone")}</span> {describe(a, columns)} · {fmtDate(a.created_at.slice(0, 10))} {fmtTime(a.created_at)}</p>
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

// Gantt-style: six weeks from a Monday, one row per task with a start or due date, bar from start to due
function Timeline({ tasks, today, from: fromParam, qs }: { tasks: Row[]; today: string; from: string; qs: (patch?: Record<string, string>) => string }) {
  const DAYS = 42;
  const base = validDay(fromParam, today);
  const from = shiftDay(base, 1 - isoDow(base)); // back to Monday
  const to = shiftDay(from, DAYS - 1);
  const idx = (d: string) => Math.round((Date.parse(d) - Date.parse(from)) / 864e5);
  const dated = tasks
    .map((t) => ({ t, s: t.start_on ?? t.due_on, e: t.due_on ?? t.start_on }))
    .filter((x): x is { t: Row; s: string; e: string } => !!x.s && !!x.e && x.e >= from && x.s <= to)
    .sort((a, b) => a.s.localeCompare(b.s));
  const undated = tasks.filter((t) => !t.start_on && !t.due_on).length;
  const weeks = Array.from({ length: DAYS / 7 }, (_, i) => shiftDay(from, i * 7));
  const nowAt = idx(today);
  const pct = (n: number) => `${(n / DAYS) * 100}%`;
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 text-sm">
        <Link href={`?${qs({ from: shiftDay(from, -28) })}`} className="btn btn-icon h-9" aria-label="Earlier" title="Earlier"><ChevronLeft /></Link>
        <Link href={`?${qs({ from: shiftDay(from, 28) })}`} className="btn btn-icon h-9" aria-label="Later" title="Later"><ChevronRight /></Link>
        <Link href={`?${qs({ from: "" })}`} className="btn btn-ghost h-9">Today</Link>
        <span className="text-muted tabular-nums">{fmtDate(from)} – {fmtDate(to)}</span>
      </div>
      {dated.length ? (
        <div className="card overflow-x-auto p-0">
          <div className="min-w-[720px]">
            <div className="grid grid-cols-[12rem_1fr] border-b border-line text-xs text-muted">
              <span className="px-4 py-2">Task</span>
              <div className="relative grid grid-cols-6">{weeks.map((w) => <span key={w} className="border-l border-line px-2 py-2 tabular-nums">{fmtDate(w)}</span>)}</div>
            </div>
            <ul className="divide-y divide-line/60">
              {dated.map(({ t, s, e }) => {
                const a = Math.max(0, idx(s)), z = Math.min(DAYS - 1, idx(e));
                const tone = t.status === "done" ? "bg-green/70" : t.due_on && t.due_on < today ? "bg-red/70" : "bg-blue/70";
                return (
                  <li key={t.id} className="grid grid-cols-[12rem_1fr] items-center">
                    <Link href={`?${qs({ task: t.id })}`} scroll={false} className={`truncate px-4 py-2 text-sm hover:underline ${t.status === "done" ? "text-muted line-through" : ""}`}>{t.title}</Link>
                    <div className="relative h-9">
                      {nowAt >= 0 && nowAt < DAYS && <span className="absolute inset-y-0 w-px bg-red/50" style={{ left: pct(nowAt + 0.5) }} aria-hidden />}
                      <Link href={`?${qs({ task: t.id })}`} scroll={false} title={`${t.title}: ${fmtDate(s)}${s !== e ? ` – ${fmtDate(e)}` : ""}`}
                        className={`absolute top-2 h-5 rounded-md ${tone} hover:opacity-80`} style={{ left: pct(a), width: pct(z - a + 1) }} />
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      ) : (
        <p className="empty"><CalendarRange /> No dated tasks in these six weeks.</p>
      )}
      {undated > 0 && <p className="text-xs text-muted">{undated} task{undated === 1 ? "" : "s"} without dates not shown. Set a start or due date to place {undated === 1 ? "it" : "them"} here.</p>}
    </div>
  );
}
