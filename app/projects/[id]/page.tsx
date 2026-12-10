import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, LogOut, Trash2, UserPlus, X } from "lucide-react";
import { pageMe } from "@/lib/me";
import { db } from "@/lib/supabase";
import { todayIn } from "@/lib/util";
import { DEFAULT_COLUMNS, type Column } from "@/lib/projects";
import { ActionForm } from "@/components/action-form";
import { SaveBar } from "@/components/save-bar";
import { Avatar } from "@/components/avatar";
import { PersonSelect } from "@/components/person-select";
import { PageHeader } from "@/components/shell";
import { addMember, deleteProject, removeMember, updateProject } from "../actions";
import { TaskViews, ViewTabs, taskCols, toRows, type Person } from "../views";

export const metadata = { title: "Project" };

export default async function Project({ params, searchParams }: PageProps<"/projects/[id]">) {
  const me = await pageMe();
  const { id } = await params;
  const sp = await searchParams;
  const sb = db();
  const [{ data: project }, { data: members }, { data: rows }] = await Promise.all([
    sb.from("projects").select("id, name, description, created_by, space_id, folder_id, owner:employees!projects_created_by_fkey(id, full_name, avatar_url), space:spaces(id, name, created_by, owner:employees!spaces_created_by_fkey(id, full_name, avatar_url), members:space_members(employee:employees(id, full_name, avatar_url)), columns:space_columns(key, name, position), folders:space_folders(id, name))").eq("id", id).maybeSingle(),
    sb.from("project_members").select("employee:employees(id, full_name, avatar_url)").eq("project_id", id),
    sb.from("tasks").select(taskCols).eq("project_id", id),
  ]);
  if (!project) notFound(); // RLS: not mine
  // entertainment board: the space's people are the team (managed on the Spaces page), the space owner owns it too, columns are the space's
  const space = project.space as unknown as { id: string; name: string; created_by: string | null; owner: Person | null; members: { employee: Person | null }[]; columns: (Column & { position: number })[]; folders: { id: string; name: string }[] } | null;
  const owns = me.role === "admin" || project.created_by === me.id || (!!space && space.created_by === me.id);
  const owner = (space ? space.owner : project.owner) as unknown as Person | null; // null when an admin made it (admins are invisible)
  const team = (space ? space.members : members ?? []).map((m) => m.employee as unknown as Person | null).filter((p): p is Person => !!p);
  const people = [...(owner ? [owner] : []), ...team]; // who tasks can be assigned to
  const columns = space ? [...space.columns].sort((a, b) => a.position - b.position) : DEFAULT_COLUMNS;
  const all = toRows(rows);

  // owner picks new members from the people they manage (same scope as the RLS add policy)
  const candidates = owns && !space
    ? await (() => {
        const q = sb.from("employees").select("id, full_name").eq("active", true).in("role", ["employee", "manager", "branch_head", "hr"]).neq("id", me.id).order("full_name");
        if (me.role === "admin") return q;
        return me.role === "manager" ? q.eq("office_id", me.office_id ?? "").eq("department_id", me.department_id ?? "") : q.eq("office_id", me.office_id ?? "");
      })()
    : null;
  const addable = (candidates?.data ?? []).filter((p) => !team.some((t) => t.id === p.id));

  const top = all.filter((t) => !t.parent_id);
  const today = todayIn();
  const done = top.filter((t) => t.status === "done").length;
  const late = top.filter((t) => t.status !== "done" && t.due_on && t.due_on < today).length;

  return (
    <>
      <PageHeader title={project.name} sub={project.description ?? `${top.length} tasks · ${done} done${late ? ` · ${late} overdue` : ""}`}>
        <Link href={space ? `/projects/space/${space.id}` : "/projects"} className="btn btn-ghost"><ArrowLeft /> {space ? space.name : "Projects"}</Link>
        <ViewTabs sp={sp} />
      </PageHeader>

      <div className="grid items-start gap-x-10 gap-y-8 xl:grid-cols-[minmax(0,1fr)_18rem]">
        <TaskViews me={me} sp={sp} rows={all} columns={columns} people={people} owns={owns} boards={[{ id, name: project.name }]} spaceId={space?.id} />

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
              <summary className="cursor-pointer py-1 text-muted hover:text-text">{space ? "Board settings" : "Project settings"}</summary>
              <ActionForm action={updateProject} keep success="Saved" className="mt-3 space-y-3">
                <input type="hidden" name="id" value={id} />
                <label className="field">Name<input name="name" required maxLength={120} defaultValue={project.name} className="input" /></label>
                <label className="field">Description<textarea name="description" maxLength={2000} rows={3} defaultValue={project.description ?? ""} className="input" /></label>
                {space && (
                  <label className="field">Folder
                    <select name="folder_id" defaultValue={project.folder_id ?? ""} className="input">
                      <option value="">No folder</option>
                      {space.folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                    </select>
                  </label>
                )}
                <SaveBar />
              </ActionForm>
              <ActionForm action={deleteProject} confirm={`Delete this ${space ? "board" : "project"} and all its tasks? This can't be undone.`} className="mt-4">
                <input type="hidden" name="id" value={id} />
                <button className="btn btn-danger"><Trash2 /> Delete {space ? "board" : "project"}</button>
              </ActionForm>
            </details>
          )}
        </aside>
      </div>
    </>
  );
}
