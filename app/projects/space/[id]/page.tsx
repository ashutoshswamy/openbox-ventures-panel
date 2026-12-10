import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Plus, SquareKanban } from "lucide-react";
import { pageMe } from "@/lib/me";
import { db } from "@/lib/supabase";
import type { Column } from "@/lib/projects";
import { ActionForm } from "@/components/action-form";
import { Avatar } from "@/components/avatar";
import { PageHeader } from "@/components/shell";
import { createBoard } from "../../actions";
import { TaskViews, ViewTabs, taskCols, type Person, type Row } from "../../views";

export const metadata = { title: "Space" };

// A space's tasks from all its boards, in one board / list / calendar (columns are the space's).
export default async function Space({ params, searchParams }: PageProps<"/projects/space/[id]">) {
  const me = await pageMe();
  const { id } = await params;
  const sp = await searchParams;
  const sb = db();
  const [{ data: space }, { data: boards }] = await Promise.all([
    sb.from("spaces").select("id, name, created_by, owner:employees!spaces_created_by_fkey(id, full_name, avatar_url), members:space_members(employee:employees(id, full_name, avatar_url)), columns:space_columns(key, name, position)").eq("id", id).maybeSingle(),
    sb.from("projects").select("id, name").eq("space_id", id).order("created_at"),
  ]);
  if (!space) notFound(); // RLS: not in this space
  const ids = (boards ?? []).map((b) => b.id);
  const { data: rows } = ids.length ? await sb.from("tasks").select(taskCols).in("project_id", ids) : { data: [] };

  const owner = space.owner as unknown as Person | null;
  const team = (space.members as unknown as { employee: Person | null }[]).map((m) => m.employee).filter((p): p is Person => !!p);
  const people = [...(owner ? [owner] : []), ...team];
  const columns = [...(space.columns as unknown as (Column & { position: number })[])].sort((a, b) => a.position - b.position);
  const all = (rows ?? []) as unknown as Row[];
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
            <ul className="space-y-1">
              {(boards ?? []).map((b) => (
                <li key={b.id}><Link href={`/projects/${b.id}`} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-surface-2">
                  <SquareKanban className="size-4 text-muted" /><span className="min-w-0 flex-1 truncate">{b.name}</span><span className="text-xs text-muted tabular-nums">{open(b.id)}</span>
                </Link></li>
              ))}
            </ul>
            <ActionForm action={createBoard} success="Board created" className="mt-2 flex gap-2">
              <input type="hidden" name="space_id" value={id} />
              <input name="name" required maxLength={120} placeholder="New board" aria-label="New board name" className="input h-9 min-w-0 flex-1" />
              <button className="btn btn-icon h-9" title="Add board" aria-label="Add board"><Plus /></button>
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
