-- ClickUp basics for every board (logistics projects and space boards alike):
-- several assignees, watchers, tags, start dates, checklists; folders between a space and its boards.

-- ── Assignees: task_assignees replaces tasks.assignee_id ──
create table task_assignees (
  task_id     uuid not null references tasks on delete cascade,
  employee_id uuid not null references employees on delete cascade,
  primary key (task_id, employee_id)
);
create index on task_assignees (employee_id);
insert into task_assignees (task_id, employee_id) select id, assignee_id from tasks where assignee_id is not null;

-- ── Watchers: hear about status changes and comments ──
create table task_watchers (
  task_id     uuid not null references tasks on delete cascade,
  employee_id uuid not null references employees on delete cascade,
  primary key (task_id, employee_id)
);
create index on task_watchers (employee_id);

-- ── Tags: free text per task; a board's / space's existing tags are offered as suggestions ──
create table task_tags (
  task_id uuid not null references tasks on delete cascade,
  tag     text not null check (tag = lower(trim(tag)) and length(tag) between 1 and 30),
  primary key (task_id, tag)
);
create index on task_tags (tag);

-- ── Checklist items inside a task (no assignee / status of their own, unlike subtasks) ──
create table task_checklist (
  id       uuid primary key default gen_random_uuid(),
  task_id  uuid not null references tasks on delete cascade,
  body     text not null check (length(trim(body)) between 1 and 300),
  done     boolean not null default false,
  position double precision not null default extract(epoch from clock_timestamp())
);
create index on task_checklist (task_id, position);

-- ── Start dates ──
alter table tasks add column start_on date;
alter table tasks add constraint tasks_dates_check check (start_on is null or due_on is null or start_on <= due_on);
alter table task_activity drop constraint task_activity_kind_check;
alter table task_activity add constraint task_activity_kind_check check (kind in ('created', 'status', 'assignee', 'priority', 'due', 'start', 'title'));

-- ── Folders: space → folder → board ──
create table space_folders (
  id       uuid primary key default gen_random_uuid(),
  space_id uuid not null references spaces on delete cascade,
  name     text not null check (length(trim(name)) between 1 and 80),
  position double precision not null default extract(epoch from clock_timestamp())
);
create index on space_folders (space_id);
alter table projects add column folder_id uuid references space_folders on delete set null; -- folder deleted → boards stay in the space

-- a board's folder must be in the board's space
create function folder_fits(p_space uuid, p_folder uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select p_folder is null or exists (select 1 from space_folders where id = p_folder and space_id = p_space)
$$;
alter table projects add constraint projects_folder_check check (folder_id is null or space_id is not null);

-- ── RLS ──
-- emp can be on a task of project p (assignees, watchers)
alter table task_assignees enable row level security;
alter table task_watchers  enable row level security;
alter table task_tags      enable row level security;
alter table task_checklist enable row level security;
alter table space_folders  enable row level security;

create function task_project(t uuid) returns uuid
language sql stable security definer set search_path = public as $$ select project_id from tasks where id = t $$;

create policy read on task_assignees for select to authenticated using (in_project(task_project(task_id)));
create policy add on task_assignees for insert to authenticated with check (in_project(task_project(task_id)) and on_project(task_project(task_id), employee_id));
create policy remove on task_assignees for delete to authenticated using (in_project(task_project(task_id)));

create policy read on task_watchers for select to authenticated using (in_project(task_project(task_id)));
create policy add on task_watchers for insert to authenticated with check (in_project(task_project(task_id)) and on_project(task_project(task_id), employee_id));
create policy remove on task_watchers for delete to authenticated using (in_project(task_project(task_id)));

create policy read on task_tags for select to authenticated using (in_project(task_project(task_id)));
create policy add on task_tags for insert to authenticated with check (in_project(task_project(task_id)));
create policy remove on task_tags for delete to authenticated using (in_project(task_project(task_id)));

create policy read on task_checklist for select to authenticated using (in_project(task_project(task_id)));
create policy add on task_checklist for insert to authenticated with check (in_project(task_project(task_id)));
create policy edit on task_checklist for update to authenticated using (in_project(task_project(task_id))) with check (in_project(task_project(task_id)));
create policy remove on task_checklist for delete to authenticated using (in_project(task_project(task_id)));

create policy read on space_folders for select to authenticated using (in_space(space_id));
create policy add on space_folders for insert to authenticated with check (in_space(space_id));
create policy edit on space_folders for update to authenticated using (in_space(space_id)) with check (in_space(space_id));
create policy remove on space_folders for delete to authenticated using (in_space(space_id));

-- tasks: assignee checks move to task_assignees
drop policy add on tasks;
create policy add on tasks for insert to authenticated with check (
  in_project(project_id) and created_by = (select id from me()) and valid_status(project_id, status)
  and (parent_id is null or exists (select 1 from tasks p where p.id = tasks.parent_id and p.project_id = tasks.project_id and p.parent_id is null))
);
drop policy edit on tasks;
create policy edit on tasks for update to authenticated using (in_project(project_id))
  with check (in_project(project_id) and valid_status(project_id, status));

-- projects: any space member files a board into one of the space's folders
drop policy edit on projects;
create policy edit on projects for update to authenticated
  using (owns_project(id) or (space_id is not null and in_space(space_id)))
  with check ((owns_project(id) or (space_id is not null and in_space(space_id))) and folder_fits(space_id, folder_id));
drop policy add on projects;
create policy add on projects for insert to authenticated with check (
  created_by = (select id from me()) and folder_fits(space_id, folder_id) and case when space_id is null
    then my_role() in ('manager', 'branch_head', 'hr', 'admin')
    else in_space(space_id) end
);

revoke update on task_assignees, task_watchers, task_tags, space_folders, task_checklist from anon, authenticated;
grant update (done, body) on task_checklist to authenticated;
grant update (name, position) on space_folders to authenticated;
grant update (start_on) on tasks to authenticated;
grant update (folder_id) on projects to authenticated;
revoke all on task_assignees, task_watchers, task_tags, task_checklist, space_folders from anon;

-- ── Activity + notifications ──
create or replace function task_changed() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  actor uuid := (select id from me());
  who text := coalesce(display_name(actor), 'Someone');
  link text := '/projects/' || new.project_id || '?task=' || new.id;
  w record;
begin
  if tg_op = 'INSERT' then
    insert into task_activity (task_id, actor_id, kind, to_value) values (new.id, actor, 'created', new.title);
    return new;
  end if;
  if new.status is distinct from old.status then
    insert into task_activity (task_id, actor_id, kind, from_value, to_value) values (new.id, actor, 'status', old.status, new.status);
    for w in select employee_id as id from task_watchers where task_id = new.id
             union select new.created_by where new.status = 'done' loop
      perform notify(w.id, case when new.status = 'done' then format('%s finished "%s"', who, new.title)
                                else format('%s moved "%s"', who, new.title) end, link);
    end loop;
  end if;
  if new.priority is distinct from old.priority then
    insert into task_activity (task_id, actor_id, kind, from_value, to_value) values (new.id, actor, 'priority', old.priority, new.priority);
  end if;
  if new.due_on is distinct from old.due_on then
    insert into task_activity (task_id, actor_id, kind, from_value, to_value) values (new.id, actor, 'due', old.due_on::text, new.due_on::text);
  end if;
  if new.start_on is distinct from old.start_on then
    insert into task_activity (task_id, actor_id, kind, from_value, to_value) values (new.id, actor, 'start', old.start_on::text, new.start_on::text);
  end if;
  if new.title is distinct from old.title then
    insert into task_activity (task_id, actor_id, kind, from_value, to_value) values (new.id, actor, 'title', old.title, new.title);
  end if;
  return new;
end $$;

create function assignee_changed() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  actor uuid := (select id from me());
  t tasks;
begin
  select * into t from tasks where id = coalesce(new.task_id, old.task_id);
  if t.id is null then return null; end if; -- task being deleted
  if tg_op = 'INSERT' then
    insert into task_activity (task_id, actor_id, kind, to_value) values (t.id, actor, 'assignee', display_name(new.employee_id));
    perform notify(new.employee_id, format('%s assigned you "%s"', coalesce(display_name(actor), 'Someone'), t.title), '/projects/' || t.project_id || '?task=' || t.id);
  else
    insert into task_activity (task_id, actor_id, kind, from_value) values (t.id, actor, 'assignee', display_name(old.employee_id));
  end if;
  return null;
end $$;
create trigger assignee_changed after insert or delete on task_assignees for each row execute function assignee_changed();

-- @Full Name → mentioned; assignees, watchers and the creator hear about other comments
create or replace function comment_added() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  t tasks;
  who text := coalesce(display_name(new.author_id), 'Someone');
  link text;
  told uuid[] := '{}';
  p record;
begin
  select * into t from tasks where id = new.task_id;
  link := '/projects/' || t.project_id || '?task=' || t.id;
  if new.body is not null then
    for p in
      select e.id from employees e
      where on_project(t.project_id, e.id) and position('@' || e.full_name in new.body) > 0
    loop
      perform notify(p.id, format('%s mentioned you on "%s"', who, t.title), link);
      told := told || p.id;
    end loop;
  end if;
  for p in
    select x.id from (
      select employee_id as id from task_assignees where task_id = t.id
      union select employee_id from task_watchers where task_id = t.id
      union select t.created_by) x
    where x.id is not null and not x.id = any (told)
  loop
    perform notify(p.id, format('%s commented on "%s"', who, t.title), link);
  end loop;
  return new;
end $$;

-- daily reminders: every assignee of a task due today / overdue since yesterday (one log row per task)
create or replace function daily_reminders() returns int
language plpgsql security definer set search_path = public as $$
declare
  day date := (now() at time zone 'Asia/Kolkata')::date;
  r record;
  a record;
  posted int := 0;
begin
  for r in
    select e.id::text as ref, 'birthday' as kind, format('Happy birthday, %s!', e.full_name) as msg
    from employees e join employee_profiles p on p.employee_id = e.id
    where e.active and e.role is distinct from 'admin' and reminder_match(p.date_of_birth, day)
    union all
    select e.id::text, 'anniversary',
      format('Congratulations %s on %s year%s at Open Box Ventures LLP!', e.full_name, y, case when y = 1 then '' else 's' end)
    from employees e, lateral (select extract(year from day)::int - extract(year from e.joined_on)::int as y) t
    where e.active and e.role is distinct from 'admin' and e.joined_on is not null and y >= 1 and reminder_match(e.joined_on, day)
    union all
    select h.id::text, 'holiday', format('Reminder: tomorrow is %s%s', h.name,
      coalesce(' (' || (select name from offices where id = h.office_id) || ' office only)', ''))
    from holidays h where h.date = day + 1
    union all
    select e.id::text, 'birthday_week', format('Heads up: %s''s birthday is in one week (%s)', e.full_name, to_char(day + 7, 'FMDy FMDD FMMon'))
    from employees e join employee_profiles p on p.employee_id = e.id
    where e.active and e.role is distinct from 'admin' and reminder_match(p.date_of_birth, day + 7)
    union all
    select e.id::text, 'anniversary_week',
      format('Heads up: %s''s %s year%s at Open Box Ventures LLP is in one week (%s)', e.full_name, y, case when y = 1 then '' else 's' end, to_char(day + 7, 'FMDy FMDD FMMon'))
    from employees e, lateral (select extract(year from day + 7)::int - extract(year from e.joined_on)::int as y) t
    where e.active and e.role is distinct from 'admin' and e.joined_on is not null and y >= 1 and reminder_match(e.joined_on, day + 7)
    union all
    select h.id::text, 'holiday_week', format('Heads up: %s is in one week (%s)%s', h.name, to_char(h.date, 'FMDy FMDD FMMon'),
      coalesce(' (' || (select name from offices where id = h.office_id) || ' office only)', ''))
    from holidays h where h.date = day + 7
  loop
    insert into reminder_log (day, kind, ref) values (day, r.kind, r.ref) on conflict do nothing;
    if found then perform post_announcement(r.msg); posted := posted + 1; end if;
  end loop;

  for r in
    select t.id, t.project_id, t.due_on, t.title from tasks t
    where t.status <> 'done' and t.due_on in (day, day - 1) and exists (select 1 from task_assignees where task_id = t.id)
  loop
    insert into reminder_log (day, kind, ref) values (day, 'task_due', r.id::text) on conflict do nothing;
    if found then
      for a in select employee_id from task_assignees where task_id = r.id loop
        perform notify(a.employee_id, format(case when r.due_on = day then 'Due today: "%s"' else 'Overdue: "%s" was due yesterday' end, r.title),
                       '/projects/' || r.project_id || '?task=' || r.id);
        posted := posted + 1;
      end loop;
    end if;
  end loop;
  return posted;
end $$;
revoke execute on function daily_reminders() from public, anon, authenticated;

-- leaving a project / space: drop their assignments there (so the tasks stay editable and nobody owns work they can't see)
create function drop_lost_assignments() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from task_assignees a using tasks t where t.id = a.task_id and a.employee_id = old.employee_id and not on_project(t.project_id, a.employee_id);
  delete from task_watchers w using tasks t where t.id = w.task_id and w.employee_id = old.employee_id and not on_project(t.project_id, w.employee_id);
  return null;
end $$;
create trigger drop_lost_assignments after delete on project_members for each row execute function drop_lost_assignments();
create trigger drop_lost_assignments after delete on space_members for each row execute function drop_lost_assignments();

alter table tasks drop column assignee_id;

alter publication supabase_realtime add table task_assignees, task_watchers, task_tags, task_checklist, space_folders;
