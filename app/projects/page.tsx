import Link from "next/link";
import { Folder, FolderKanban, FolderPlus, LogOut, Plus, Save, Settings, SquareKanban, Trash2, UserPlus, X } from "lucide-react";
import { pageMe, sameSide, type Assigned } from "@/lib/me";
import { db } from "@/lib/supabase";
import { fmtDate, todayIn } from "@/lib/util";
import { byPriority, PRIORITY, statusName, DEFAULT_COLUMNS, type Card, type Column } from "@/lib/projects";
import { ActionForm } from "@/components/action-form";
import { Avatar } from "@/components/avatar";
import { PersonSelect } from "@/components/person-select";
import { PageHeader } from "@/components/shell";
import { addSpaceMember, createBoard, createProject, createSpace, deleteSpace, removeSpaceMember, renameSpace } from "./actions";

export const metadata = { title: "Projects" };

type MyTask = Card & { project_id: string; project: { name: string; space_id: string | null } };

// Logistics: projects. Entertainment (me.ent): the same boards, grouped in spaces.
export default async function Projects() {
  const me = await pageMe();
  const sb = db();
  // RLS: projects I own or am a member of, boards in my spaces (admins: all)
  const [{ data: projects }, { data: mine }, { data: spaceCols }] = await Promise.all([
    sb.from("projects").select("id, name, description, space_id, folder_id, tasks(status, due_on, parent_id)").order("created_at", { ascending: false }),
    sb.from("tasks").select("id, title, status, priority, due_on, project_id, project:projects(name, space_id), mine:task_assignees!inner(employee_id)").eq("mine.employee_id", me.id).neq("status", "done"),
    me.ent ? sb.from("space_columns").select("space_id, key, name") : { data: [] }, // status names for space boards
  ]);
  const colsOf = (spaceId: string | null): Column[] => spaceId ? (spaceCols ?? []).filter((c) => c.space_id === spaceId) : DEFAULT_COLUMNS;
  const today = todayIn();
  const tasks = ((mine ?? []) as unknown as MyTask[]).sort(byPriority);
  const groups: [string, MyTask[], string][] = [
    ["Overdue", tasks.filter((t) => t.due_on && t.due_on < today), "text-red"],
    ["Due today", tasks.filter((t) => t.due_on === today), "text-amber"],
    ["Upcoming", tasks.filter((t) => t.due_on && t.due_on > today), ""],
    ["No due date", tasks.filter((t) => !t.due_on), ""],
  ];

  // Top-level tasks only, like the board and the overview card
  const cards: BoardInfo[] = (projects ?? []).map((p) => {
    const top = p.tasks.filter((t) => !t.parent_id);
    const done = top.filter((t) => t.status === "done").length;
    const late = top.filter((t) => t.status !== "done" && t.due_on && t.due_on < today).length;
    return { ...p, total: top.length, done, late };
  });
  const assigned = tasks.length ? `${tasks.length} open task${tasks.length > 1 ? "s" : ""} assigned to you` : "nothing assigned to you";

  return (
    <>
      {me.ent ? (
        <PageHeader title="Spaces" sub={`${cards.length} board${cards.length === 1 ? "" : "s"} · ${assigned}`}>
          <details className="relative">
            <summary className={`btn btn-primary ${bare}`}><Plus /> New space</summary>
            <ActionForm action={createSpace} success="Space created" className={pop}>
              <label className="field">Name<input name="name" required maxLength={80} placeholder="Music videos" className="input" autoFocus /></label>
              <button className="btn btn-primary w-full"><FolderKanban /> Create space</button>
            </ActionForm>
          </details>
        </PageHeader>
      ) : (
        <PageHeader title="Projects" sub={`${cards.length} project${cards.length === 1 ? "" : "s"} · ${assigned}`}>
          {me.role !== "employee" && (
            <details className="relative">
              <summary className={`btn btn-primary ${bare}`}><Plus /> New project</summary>
              <ActionForm action={createProject} success="Project created" className={pop}>
                <label className="field">Name<input name="name" required maxLength={120} placeholder="Website relaunch" className="input" autoFocus /></label>
                <label className="field">Description<textarea name="description" maxLength={2000} rows={3} className="input" /></label>
                <button className="btn btn-primary w-full"><FolderPlus /> Create project</button>
              </ActionForm>
            </details>
          )}
        </PageHeader>
      )}

      <div className="grid items-start gap-x-10 gap-y-10 lg:grid-cols-[minmax(0,1fr)_22rem]">
        {me.ent ? <SpaceList me={me} boards={cards} /> : (
          <section className="order-2 lg:order-1">
            <h2 className="h2"><SquareKanban /> All projects</h2>
            {cards.length ? (
              <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-3">{cards.map((p) => <BoardCard key={p.id} p={p} />)}</div>
            ) : (
              <p className="empty"><SquareKanban /> {me.role === "employee" ? "You haven't been added to a project yet." : "No projects yet. Create the first one."}</p>
            )}
          </section>
        )}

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
                            <p className="text-xs text-muted">{t.project.name} · {statusName(colsOf(t.project.space_id), t.status)}{t.due_on && ` · ${fmtDate(t.due_on)}`}</p>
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

type BoardInfo = { id: string; name: string; description: string | null; space_id: string | null; folder_id: string | null; total: number; done: number; late: number };

const pop = "absolute right-0 z-20 mt-2 w-[min(22rem,calc(100vw-2rem))] space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-lg";
const bare = "list-none [&::-webkit-details-marker]:hidden";

function BoardCard({ p }: { p: BoardInfo }) {
  return (
    <Link href={`/projects/${p.id}`} className="card card-link flex flex-col">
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
  );
}

// ── Entertainment: spaces hold boards; a space's people work on every board in it ──

type Person = { id: string; full_name: string; avatar_url: string | null };
type Space = { id: string; name: string; created_by: string | null; owner: Person | null; members: { employee: Person | null }[]; folders: { id: string; name: string }[] };

async function SpaceList({ me, boards }: { me: Assigned; boards: BoardInfo[] }) {
  const sb = db();
  const [{ data }, { data: staff }] = await Promise.all([
    sb.from("spaces").select("id, name, created_by, owner:employees!spaces_created_by_fkey(id, full_name, avatar_url), members:space_members(employee:employees(id, full_name, avatar_url)), folders:space_folders(id, name)").order("created_at"),
    sb.from("employees").select("id, full_name").eq("active", true).not("clerk_user_id", "is", null).or("role.is.null,role.neq.admin").order("full_name"),
  ]);
  const spaces = (data ?? []) as unknown as Space[];
  const colleagues = await sameSide(me, staff ?? []); // entertainment people only (RLS checks it too)
  return (
    <div className="order-2 space-y-10 lg:order-1">
      {spaces.map((s) => {
        const owns = me.role === "admin" || s.created_by === me.id;
        const team = [...(s.owner ? [s.owner] : []), ...s.members.map((m) => m.employee).filter((p): p is Person => !!p)];
        const addable = colleagues.filter((c) => !team.some((t) => t.id === c.id));
        const inSpace = boards.filter((b) => b.space_id === s.id);
        const folders = [...s.folders].sort((a, b) => a.name.localeCompare(b.name));
        return (
          <section key={s.id} aria-label={s.name}>
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <h2 className="h2 mb-0 min-w-0 flex-1 break-words"><Link href={`/projects/space/${s.id}`} className="inline-flex items-center gap-2 hover:underline"><FolderKanban /> {s.name}</Link> <span className="font-normal text-muted tabular-nums">{inSpace.length}</span></h2>
              <div className="flex -space-x-1.5" aria-label={`${team.length} people`}>
                {team.slice(0, 6).map((p) => <span key={p.id} title={p.full_name}><Avatar name={p.full_name} src={p.avatar_url} size="size-7 text-[11px] ring-2 ring-surface" /></span>)}
                {team.length > 6 && <span className="grid size-7 place-items-center rounded-full bg-surface-2 text-[11px] ring-2 ring-surface">+{team.length - 6}</span>}
              </div>
              <details className="relative">
                <summary className={`btn ${bare}`}><Plus /> Board</summary>
                <ActionForm action={createBoard} success="Board created" className={pop}>
                  <input type="hidden" name="space_id" value={s.id} />
                  <label className="field">Name<input name="name" required maxLength={120} placeholder="Shoot schedule" className="input" autoFocus /></label>
                  <label className="field">Description<textarea name="description" maxLength={2000} rows={3} className="input" /></label>
                  {folders.length > 0 && (
                    <label className="field">Folder
                      <select name="folder_id" defaultValue="" className="input">
                        <option value="">No folder</option>
                        {folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                      </select>
                    </label>
                  )}
                  <button className="btn btn-primary w-full"><SquareKanban /> Create board</button>
                </ActionForm>
              </details>
              <details className="relative">
                <summary className={`btn btn-icon ${bare}`} title="People and settings" aria-label={`${s.name}: people and settings`}><Settings /></summary>
                <div className={pop}>
                  {owns && (
                    <ActionForm action={renameSpace} keep success="Space renamed" className="flex gap-2">
                      <input type="hidden" name="id" value={s.id} />
                      <input name="name" required maxLength={80} defaultValue={s.name} aria-label="Space name" className="input flex-1" />
                      <button className="btn btn-icon" title="Save" aria-label="Save name"><Save /></button>
                    </ActionForm>
                  )}
                  <ul className="space-y-2">
                    {team.map((p) => (
                      <li key={p.id} className="flex items-center gap-2.5 text-sm">
                        <Avatar name={p.full_name} src={p.avatar_url} size="size-7 text-[11px]" />
                        <span className="flex-1 truncate">{p.full_name}</span>
                        {p.id === s.created_by ? <span className="badge">Owner</span> : (owns || p.id === me.id) && (
                          <ActionForm action={removeSpaceMember} success={p.id === me.id ? "You left the space" : "Removed"} confirm={p.id === me.id ? "Leave this space? You lose access to its boards." : `Remove ${p.full_name}?`}>
                            <input type="hidden" name="space_id" value={s.id} />
                            <input type="hidden" name="employee_id" value={p.id} />
                            <button className="btn btn-ghost btn-icon btn-danger h-7" title={p.id === me.id ? "Leave" : "Remove"} aria-label={p.id === me.id ? "Leave space" : `Remove ${p.full_name}`}>{p.id === me.id ? <LogOut /> : <X />}</button>
                          </ActionForm>
                        )}
                      </li>
                    ))}
                  </ul>
                  {owns && (
                    <ActionForm action={addSpaceMember} success="Added to the space" className="flex gap-2">
                      <input type="hidden" name="space_id" value={s.id} />
                      <div className="min-w-0 flex-1"><PersonSelect name="employee_id" required placeholder="Add a person" ariaLabel="Add a person" options={addable.map((p) => ({ id: p.id, label: p.full_name }))} /></div>
                      <button className="btn btn-icon" title="Add" aria-label="Add person"><UserPlus /></button>
                    </ActionForm>
                  )}
                  {owns && (
                    <ActionForm action={deleteSpace} confirm={`Delete ${s.name} with all its boards and tasks? This can't be undone.`}>
                      <input type="hidden" name="id" value={s.id} />
                      <button className="btn btn-danger w-full"><Trash2 /> Delete space</button>
                    </ActionForm>
                  )}
                </div>
              </details>
            </div>
            {inSpace.length ? (
              <div className="space-y-5">
                {[{ id: null, name: "" }, ...folders].map((f) => {
                  const list = inSpace.filter((b) => b.folder_id === f.id);
                  return list.length > 0 && (
                    <div key={f.id ?? ""}>
                      {f.id && <h3 className="mb-2 flex items-center gap-2 text-sm font-medium text-muted"><Folder className="size-4" /> {f.name}</h3>}
                      <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-3">{list.map((p) => <BoardCard key={p.id} p={p} />)}</div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="empty"><SquareKanban /> No boards yet. Add one with + Board.</p>
            )}
          </section>
        );
      })}
      {!spaces.length && <p className="empty"><FolderKanban /> No spaces yet. Create one, then add boards and people to it.</p>}
    </div>
  );
}
