-- Projects (ClickUp-style task boards) replace personal to-dos.
-- Staff (manager, branch head, HR, admin) create a project and add people they manage as members.
-- Members see the board, add / move / edit tasks and subtasks (one level), comment and attach files to comments. The creator (owner) and admins rename, delete, manage members.

drop table if exists todos cascade;

create table projects (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(trim(name)) between 1 and 120),
  description text check (length(description) <= 2000),
  created_by  uuid references employees on delete set null,
  created_at  timestamptz not null default now()
);

create table project_members (
  project_id  uuid not null references projects on delete cascade,
  employee_id uuid not null references employees on delete cascade,
  primary key (project_id, employee_id)
);
create index on project_members (employee_id);

create table tasks (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references projects on delete cascade,
  parent_id   uuid references tasks on delete cascade, -- subtask of (one level, same project: add policy)
  title       text not null check (length(trim(title)) between 1 and 300),
  description text check (length(description) <= 5000),
  status      text not null default 'todo' check (status in ('todo', 'in_progress', 'review', 'done')),
  priority    text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  assignee_id uuid references employees on delete set null,
  due_on      date,
  created_by  uuid references employees on delete set null,
  created_at  timestamptz not null default now()
);
create index on tasks (project_id, status);
create index on tasks (parent_id) where parent_id is not null;
create index on tasks (assignee_id) where status <> 'done';

create table task_comments (
  id         uuid primary key default gen_random_uuid(),
  task_id    uuid not null references tasks on delete cascade,
  author_id  uuid references employees on delete set null,
  body       text check (length(body) <= 4000),
  attachment_path text, -- 'attachments' bucket, uploader's own folder
  created_at timestamptz not null default now(),
  check (length(trim(body)) > 0 or attachment_path is not null)
);
create index on task_comments (task_id, created_at);

-- owner: creator or admin
create function owns_project(p uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select is_admin() or exists (select 1 from projects where id = p and created_by = (select id from me()))
$$;

-- emp is on the project (member or creator)
create function on_project(p uuid, emp uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from project_members where project_id = p and employee_id = emp)
      or exists (select 1 from projects where id = p and created_by = emp)
$$;

-- I can see / work on the project
create function in_project(p uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select is_admin() or on_project(p, (select id from me()))
$$;

alter table projects        enable row level security;
alter table project_members enable row level security;
alter table tasks           enable row level security;
alter table task_comments   enable row level security;

-- created_by check inline (not in_project): insert … returning must see the new row in the same statement
create policy read on projects for select to authenticated
  using (created_by = (select id from me()) or in_project(id));
create policy add on projects for insert to authenticated
  with check (created_by = (select id from me()) and my_role() in ('manager', 'branch_head', 'hr', 'admin'));
create policy edit on projects for update to authenticated using (owns_project(id)) with check (owns_project(id));
create policy remove on projects for delete to authenticated using (owns_project(id));

create policy read on project_members for select to authenticated using (in_project(project_id));
-- owner adds people they manage (admins: anyone); admins aren't members (they're invisible to everyone else)
create policy add on project_members for insert to authenticated with check (
  owns_project(project_id) and manages(employee_id)
  and exists (select 1 from employees e where e.id = employee_id and e.active and e.role is distinct from 'admin')
);
-- owner removes anyone; a member can leave
create policy remove on project_members for delete to authenticated
  using (owns_project(project_id) or employee_id = (select id from me()));

create policy read on tasks for select to authenticated using (in_project(project_id));
create policy add on tasks for insert to authenticated with check (
  in_project(project_id) and created_by = (select id from me())
  and (assignee_id is null or on_project(project_id, assignee_id))
  and (parent_id is null or exists (select 1 from tasks p where p.id = tasks.parent_id and p.project_id = tasks.project_id and p.parent_id is null))
);
create policy edit on tasks for update to authenticated using (in_project(project_id))
  with check (in_project(project_id) and (assignee_id is null or on_project(project_id, assignee_id)));
create policy remove on tasks for delete to authenticated
  using (created_by = (select id from me()) or owns_project(project_id));

create policy read on task_comments for select to authenticated
  using (exists (select 1 from tasks t where t.id = task_id and in_project(t.project_id)));
create policy add on task_comments for insert to authenticated with check (
  author_id = (select id from me()) and exists (select 1 from tasks t where t.id = task_id and in_project(t.project_id))
  and (attachment_path is null or attachment_path like (select id from me())::text || '/%') -- own uploads only
);
create policy remove on task_comments for delete to authenticated using (author_id = (select id from me()));

-- updates limited to what the app changes (tasks can't move between projects or parents, comments aren't edited)
revoke update on projects, project_members, tasks, task_comments from anon, authenticated;
grant update (name, description) on projects to authenticated;
grant update (title, description, status, priority, assignee_id, due_on) on tasks to authenticated;
revoke all on projects, project_members, tasks, task_comments from anon;

alter publication supabase_realtime add table projects, project_members, tasks, task_comments;

-- comment attachments count as referenced, so the per-user upload sweep keeps them
create or replace function orphan_uploads(owner uuid) returns table (bucket text, name text)
language plpgsql stable security definer set search_path = public as $$
begin
  return query
    select o.bucket_id::text, o.name::text from storage.objects o
    where o.bucket_id in ('attachments', 'leave-docs') and o.name like owner::text || '/%'
      and o.created_at < now() - interval '1 day'
      and not exists (select 1 from messages m where m.attachment_path = o.name)
      and not exists (select 1 from leave_requests l where l.doc_path = o.name)
      and not exists (select 1 from task_comments c where c.attachment_path = o.name);
end $$;
revoke execute on function orphan_uploads(uuid) from public, anon, authenticated;
