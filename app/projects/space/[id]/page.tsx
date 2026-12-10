import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Folder, FolderPlus, Plus, Save, SquareKanban, Trash2 } from "lucide-react";
import { pageMe } from "@/lib/me";
import { db } from "@/lib/supabase";
import type { Column } from "@/lib/projects";
import { ActionForm } from "@/components/action-form";
import { Avatar } from "@/components/avatar";
import { PageHeader } from "@/components/shell";
import { createBoard, createFolder, deleteFolder, renameFolder } from "../../actions";
import { TaskViews, ViewTabs, taskCols, toRows, type Person } from "../../views";

export const metadata = { title: "Space" };

// A space's tasks from all its boards, in one board / list / calendar (columns are the space's).
export default async function Space({ params, searchParams }: PageProps<"/projects/space/[id]">) {
  const me = await pageMe();
  const { id } = await params;
  const sp = await searchParams;
  const sb = db();
  const [{ data: space }, { data: boards }] = await Promise.all([
    sb.from("spaces").select("id, name, created_by, owner:employees!spaces_created_by_fkey(id, full_name, avatar_url), members:space_members(employee:employees(id, full_name, avatar_url)), columns:space_columns(key, name, position), folders:space_folders(id, name)").eq("id", id).maybeSingle(),
    sb.from("projects").select("id, name, folder_id").eq("space_id", id).order("created_at"),
  ]);
  if (!space) notFound(); // RLS: not in this space
  const ids = (boards ?? []).map((b) => b.id);
  const { data: rows } = ids.length ? await sb.from("tasks").select(taskCols).in("project_id", ids) : { data: [] };

  const owner = space.owner as unknown as Person | null;
  const team = (space.members as unknown as { employee: Person | null }[]).map((m) => m.employee).filter((p): p is Person => !!p);
  const people = [...(owner ? [owner] : []), ...team];
  const columns = [...(space.columns as unknown as (Column & { position: number })[])].sort((a, b) => a.position - b.position);
  const all = toRows(rows);
  const folders = [...(space.folders as { id: string; name: string }[])].sort((a, b) => a.name.localeCompare(b.name));
  const open = (b: string) => all.filter((t) => t.project_id === b && !t.parent_id && t.status !== "done").length;

  return (
    <>
      <PageHeader title={space.name} sub={`${boards?.length ?? 0} board${boards?.length === 1 ? "" : "s"} · ${all.filter((t) => !t.parent_id && t.status !== "done").length} open tasks`}>
        <Link href="/projects" className="btn btn-ghost"><ArrowLeft /> Spaces</Link>
        <ViewTabs sp={sp} />
      </PageHeader>

      <div className="grid items-start gap-x-10 gap-y-8 xl:grid-cols-[minmax(0,1fr)_18rem]">
        {boards?.length ? (
          <TaskViews me={me} sp={sp} rows={all} columns={columns} people={people} owns={me.role === "admin" || space.created_by === me.id} boards={boards} spaceId={id} />
        ) : (
          <p className="empty"><SquareKanban /> No boards yet. Add one to start adding tasks.</p>
        )}

        <aside className="space-y-8">
          <section>
            <h2 className="h2">Boards</h2>
            {/* boards outside folders first, then each folder (folder menu: rename / delete; its boards move out on delete) */}
            <BoardLinks boards={(boards ?? []).filter((b) => !b.folder_id)} open={open} />
            {folders.map((f) => (
              <div key={f.id} className="mt-3">
                <details className="group/f">
                  <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-2 py-1.5 text-sm font-medium hover:bg-surface-2 [&::-webkit-details-marker]:hidden" title="Folder settings">
                    <Folder className="size-4 text-muted" /><span className="min-w-0 flex-1 truncate">{f.name}</span>
                  </summary>
                  <div className="my-2 space-y-2 rounded-lg border border-line p-2">
                    <ActionForm action={renameFolder} keep success="Folder renamed" className="flex gap-2">
                      <input type="hidden" name="id" value={f.id} />
                      <input name="name" required maxLength={80} defaultValue={f.name} aria-label="Folder name" className="input h-8 min-w-0 flex-1" />
                      <button className="btn btn-icon h-8" title="Save" aria-label="Save folder name"><Save /></button>
                    </ActionForm>
                    <ActionForm action={deleteFolder} confirm={`Delete the ${f.name} folder? Its boards stay in the space.`}>
                      <input type="hidden" name="id" value={f.id} />
                      <button className="btn btn-ghost btn-danger h-8 w-full"><Trash2 /> Delete folder</button>
                    </ActionForm>
                  </div>
                </details>
                <div className="ml-3 border-l border-line pl-2"><BoardLinks boards={(boards ?? []).filter((b) => b.folder_id === f.id)} open={open} /></div>
              </div>
            ))}
            <ActionForm action={createBoard} success="Board created" className="mt-3 flex flex-wrap gap-2">
              <input type="hidden" name="space_id" value={id} />
              <input name="name" required maxLength={120} placeholder="New board" aria-label="New board name" className="input h-9 min-w-0 flex-1" />
              {folders.length > 0 && (
                <select name="folder_id" defaultValue="" aria-label="Folder" className="input h-9 w-auto max-w-32">
                  <option value="">No folder</option>
                  {folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                </select>
              )}
              <button className="btn btn-icon h-9" title="Add board" aria-label="Add board"><Plus /></button>
            </ActionForm>
            <ActionForm action={createFolder} success="Folder created" className="mt-2 flex gap-2">
              <input type="hidden" name="space_id" value={id} />
              <input name="name" required maxLength={80} placeholder="New folder" aria-label="New folder name" className="input h-9 min-w-0 flex-1" />
              <button className="btn btn-icon h-9" title="Add folder" aria-label="Add folder"><FolderPlus /></button>
            </ActionForm>
          </section>
          <section>
            <h2 className="h2">Team</h2>
            <ul className="space-y-2">
              {people.map((p) => (
                <li key={p.id} className="flex items-center gap-2.5 text-sm">
                  <Avatar name={p.full_name} src={p.avatar_url} size="size-7 text-[11px]" />
                  <span className="flex-1 truncate">{p.full_name}</span>
                  {p.id === space.created_by && <span className="badge">Owner</span>}
                </li>
              ))}
            </ul>
            <p className="mt-3 text-xs text-muted">Manage people from the space&apos;s settings on Spaces.</p>
          </section>
        </aside>
      </div>
    </>
  );
}

function BoardLinks({ boards, open }: { boards: { id: string; name: string }[]; open: (id: string) => number }) {
  if (!boards.length) return null;
  return (
    <ul className="space-y-1">
      {boards.map((b) => (
        <li key={b.id}><Link href={`/projects/${b.id}`} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-surface-2">
          <SquareKanban className="size-4 text-muted" /><span className="min-w-0 flex-1 truncate">{b.name}</span><span className="text-xs text-muted tabular-nums">{open(b.id)}</span>
        </Link></li>
      ))}
    </ul>
  );
}
