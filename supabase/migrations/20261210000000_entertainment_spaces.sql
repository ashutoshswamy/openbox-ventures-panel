-- Entertainment workspace. Entertainment staff (employee_profiles.company = 'entertainment') get their own panel:
-- ClickUp-style spaces that hold boards (projects with space_id). A space's members work on every board in it.
-- Entertainment and logistics people are kept apart: no DMs or group adds across the two sides (admins excepted).

create function is_ent(emp uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from employee_profiles where employee_id = emp and company = 'entertainment')
$$;

create table spaces (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (length(trim(name)) between 1 and 80),
  created_by uuid references employees on delete set null,
  created_at timestamptz not null default now()
);

create table space_members (
  space_id    uuid not null references spaces on delete cascade,
  employee_id uuid not null references employees on delete cascade,
  primary key (space_id, employee_id)
);
create index on space_members (employee_id);

alter table projects add column space_id uuid references spaces on delete cascade; -- null: logistics project
create index on projects (space_id) where space_id is not null;

-- owner: creator or admin
create function owns_space(s uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select is_admin() or exists (select 1 from spaces where id = s and created_by = (select id from me()))
$$;

create function on_space(s uuid, emp uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from space_members where space_id = s and employee_id = emp)
      or exists (select 1 from spaces where id = s and created_by = emp)
$$;

create function in_space(s uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select is_admin() or on_space(s, (select id from me()))
$$;

-- boards in a space: the space's people are the team; other projects keep their own members
create or replace function on_project(p uuid, emp uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select case when x.space_id is null
      then x.created_by = emp or exists (select 1 from project_members where project_id = p and employee_id = emp)
      else on_space(x.space_id, emp) end
    from projects x where x.id = p
  ), false)
$$;

-- space owners manage every board in their space
create or replace function owns_project(p uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select is_admin() or exists (select 1 from projects where id = p and (created_by = (select id from me()) or (space_id is not null and owns_space(space_id))))
$$;

alter table spaces        enable row level security;
alter table space_members enable row level security;

create policy read on spaces for select to authenticated using (created_by = (select id from me()) or in_space(id));
create policy add on spaces for insert to authenticated with check (created_by = (select id from me()) and is_ent(created_by));
create policy edit on spaces for update to authenticated using (owns_space(id)) with check (owns_space(id));
create policy remove on spaces for delete to authenticated using (owns_space(id));

create policy read on space_members for select to authenticated using (in_space(space_id));
create policy add on space_members for insert to authenticated with check (
  owns_space(space_id) and is_ent(employee_id) and exists (select 1 from employees e where e.id = employee_id and e.active)
);
create policy remove on space_members for delete to authenticated using (owns_space(space_id) or employee_id = (select id from me()));

-- boards in a space: anyone in the space creates them; other projects stay staff-only
drop policy add on projects;
create policy add on projects for insert to authenticated with check (
  created_by = (select id from me()) and case when space_id is null
    then my_role() in ('manager', 'branch_head', 'hr', 'admin')
    else in_space(space_id) end
);
-- space boards have no project members (the space is the team)
drop policy add on project_members;
create policy add on project_members for insert to authenticated with check (
  owns_project(project_id) and manages(employee_id)
  and exists (select 1 from projects p where p.id = project_id and p.space_id is null)
  and exists (select 1 from employees e where e.id = employee_id and e.active and e.role is distinct from 'admin')
);

revoke update on spaces, space_members from anon, authenticated;
grant update (name) on spaces to authenticated;
revoke all on spaces, space_members from anon;

alter publication supabase_realtime add table spaces, space_members;

-- chat: no DMs across the two sides
create or replace function dm_with(other uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  my uuid := (select id from me());
  ch uuid;
begin
  if my is null then raise exception 'Not an active employee'; end if;
  if other = my then raise exception 'Cannot DM yourself'; end if;
  if not exists (select 1 from employees where id = other and active) then raise exception 'Unknown employee'; end if;
  select a.channel_id into ch
  from channel_members a
  join channel_members b on b.channel_id = a.channel_id and b.employee_id = other
  join channels c on c.id = a.channel_id and c.type = 'dm'
  where a.employee_id = my
  limit 1;
  if ch is null then
    if not is_admin() and exists (select 1 from employees where id = other and role = 'admin') then
      raise exception 'Admins can''t be messaged directly. Use Report an issue instead.';
    end if;
    if not is_admin() and is_ent(my) <> is_ent(other) then
      raise exception 'Entertainment and logistics teams can''t message each other directly';
    end if;
    insert into channels (type, created_by) values ('dm', my) returning id into ch;
    insert into channel_members (channel_id, employee_id) values (ch, my), (ch, other);
  else
    update channel_members set hidden_at = null where channel_id = ch and employee_id = my;
  end if;
  return ch;
end $$;

-- chat: groups only take people from the adder's side (admins add anyone)
drop policy if exists add on channel_members;
create policy add on channel_members for insert to authenticated with check (
  (exists (select 1 from channels c where c.id = channel_id and not c.announcements and (
       (c.type = 'group' and c.created_by = (select id from me()))
    or (c.type in ('group', 'department', 'office') and (is_admin() or (my_role() = 'hr' and (select id from me()) is not null)))))
  )
  and exists (select 1 from employees e where e.id = employee_id and e.role is distinct from 'admin') -- admins aren't chat members (and are invisible to non-admins)
  and (is_admin() or is_ent(employee_id) = is_ent((select id from me())))
);
