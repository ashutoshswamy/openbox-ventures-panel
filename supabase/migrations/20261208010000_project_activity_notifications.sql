-- Projects, round 2: card order, per-task activity log, in-app notifications, due / overdue task reminders.
-- Activity and notifications are written by triggers (security definer) only, so every path through the API records them.

-- ── Card order within a board column (fractional: a drop between two cards takes the midpoint) ──
alter table tasks add column position double precision not null default extract(epoch from clock_timestamp());
grant update (position) on tasks to authenticated;

-- ── Activity log ──
create table task_activity (
  id         uuid primary key default gen_random_uuid(),
  task_id    uuid not null references tasks on delete cascade,
  actor_id   uuid references employees on delete set null,
  kind       text not null check (kind in ('created', 'status', 'assignee', 'priority', 'due', 'title')),
  from_value text, -- display snapshot: status / priority key, person's name, date
  to_value   text,
  created_at timestamptz not null default now()
);
create index on task_activity (task_id, created_at);
create index on task_activity (actor_id, created_at) where kind = 'status';

alter table task_activity enable row level security;
create policy read on task_activity for select to authenticated
  using (exists (select 1 from tasks t where t.id = task_id and in_project(t.project_id)));
revoke insert, update, delete on task_activity from anon, authenticated;
revoke all on task_activity from anon;

-- ── Notifications (bell in the shell + browser notification via Realtime) ──
create table notifications (
  id          uuid primary key default gen_random_uuid(),
  employee_id uuid not null references employees on delete cascade,
  body        text not null,
  href        text,
  read_at     timestamptz,
  created_at  timestamptz not null default now()
);
create index on notifications (employee_id, created_at desc);

alter table notifications enable row level security;
create policy read on notifications for select to authenticated using (employee_id = (select id from me()));
create policy mark on notifications for update to authenticated
  using (employee_id = (select id from me())) with check (employee_id = (select id from me()));
create policy remove on notifications for delete to authenticated using (employee_id = (select id from me()));
revoke insert, update on notifications from anon, authenticated;
grant update (read_at) on notifications to authenticated;
revoke all on notifications from anon;

-- name shown in activity / notifications; admins stay anonymous
create function display_name(emp uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when e.role = 'admin' then 'An admin' else e.full_name end from employees e where e.id = emp
$$;

-- never notify yourself or an inactive / admin account
create function notify(emp uuid, msg text, link text) returns void
language sql security definer set search_path = public as $$
  insert into notifications (employee_id, body, href)
  select emp, left(msg, 500), link from employees e
  where e.id = emp and e.active and e.role is distinct from 'admin' and emp is distinct from (select id from me())
$$;

create function task_changed() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  actor uuid := (select id from me());
  who text := coalesce(display_name(actor), 'Someone');
  link text := '/projects/' || new.project_id || '?task=' || new.id;
begin
  if tg_op = 'INSERT' then
    insert into task_activity (task_id, actor_id, kind, to_value) values (new.id, actor, 'created', new.title);
    perform notify(new.assignee_id, format('%s assigned you "%s"', who, new.title), link);
    return new;
  end if;
  if new.status is distinct from old.status then
    insert into task_activity (task_id, actor_id, kind, from_value, to_value) values (new.id, actor, 'status', old.status, new.status);
    if new.status = 'done' then perform notify(new.created_by, format('%s finished "%s"', who, new.title), link); end if;
  end if;
  if new.assignee_id is distinct from old.assignee_id then
    insert into task_activity (task_id, actor_id, kind, from_value, to_value)
    values (new.id, actor, 'assignee', display_name(old.assignee_id), display_name(new.assignee_id));
    perform notify(new.assignee_id, format('%s assigned you "%s"', who, new.title), link);
  end if;
  if new.priority is distinct from old.priority then
    insert into task_activity (task_id, actor_id, kind, from_value, to_value) values (new.id, actor, 'priority', old.priority, new.priority);
  end if;
  if new.due_on is distinct from old.due_on then
    insert into task_activity (task_id, actor_id, kind, from_value, to_value) values (new.id, actor, 'due', old.due_on::text, new.due_on::text);
  end if;
  if new.title is distinct from old.title then
    insert into task_activity (task_id, actor_id, kind, from_value, to_value) values (new.id, actor, 'title', old.title, new.title);
  end if;
  return new;
end $$;
create trigger task_changed after insert or update on tasks for each row execute function task_changed();

-- @Full Name (as MentionInput writes it) → mentioned; assignee and creator hear about other comments
create function comment_added() returns trigger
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
  for p in select distinct x as id from unnest(array[t.assignee_id, t.created_by]) x where x is not null and not x = any (told) loop
    perform notify(p.id, format('%s commented on "%s"', who, t.title), link);
  end loop;
  return new;
end $$;
create trigger comment_added after insert on task_comments for each row execute function comment_added();

revoke execute on function notify(uuid, text, text) from public, anon, authenticated;

-- ── Daily reminders: + tasks due today / overdue since yesterday, to the assignee (once each, via reminder_log) ──
create or replace function daily_reminders() returns int
language plpgsql security definer set search_path = public as $$
declare
  day date := (now() at time zone 'Asia/Kolkata')::date;
  r record;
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
    select t.id, t.assignee_id, t.project_id, t.due_on, t.title from tasks t
    where t.status <> 'done' and t.assignee_id is not null and t.due_on in (day, day - 1)
  loop
    insert into reminder_log (day, kind, ref) values (day, 'task_due', r.id::text) on conflict do nothing;
    if found then
      perform notify(r.assignee_id, format(case when r.due_on = day then 'Due today: "%s"' else 'Overdue: "%s" was due yesterday' end, r.title),
                     '/projects/' || r.project_id || '?task=' || r.id);
      posted := posted + 1;
    end if;
  end loop;
  return posted;
end $$;
revoke execute on function daily_reminders() from public, anon, authenticated;

alter publication supabase_realtime add table task_activity, notifications;
