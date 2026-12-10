-- Board columns per space (ClickUp-style statuses): every board in a space shares its columns, so the space can show
-- one board across all of them. Space members rename, add, reorder and remove columns.
-- Keys stay stable when a column is renamed. 'todo' (where new tasks land) and 'done' (finished: progress, notifications,
-- reminders) always exist; other keys are custom. Logistics projects keep the fixed four.

create table space_columns (
  space_id uuid not null references spaces on delete cascade,
  key      text not null check (key ~ '^[a-z0-9_]{1,40}$'),
  name     text not null check (length(trim(name)) between 1 and 40),
  position double precision not null,
  primary key (space_id, key)
);

create function seed_space_columns() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into space_columns (space_id, key, name, position) values
    (new.id, 'todo', 'To do', 1), (new.id, 'in_progress', 'In progress', 2), (new.id, 'review', 'Review', 3), (new.id, 'done', 'Done', 1000);
  return new;
end $$;
create trigger seed_columns after insert on spaces for each row execute function seed_space_columns();

insert into space_columns (space_id, key, name, position)
select s.id, c.key, c.name, c.position from spaces s,
  (values ('todo', 'To do', 1), ('in_progress', 'In progress', 2), ('review', 'Review', 3), ('done', 'Done', 1000)) c(key, name, position)
on conflict do nothing;

-- a task's status must be a column of its board
alter table tasks drop constraint tasks_status_check;
alter table tasks add constraint tasks_status_check check (status ~ '^[a-z0-9_]{1,40}$');

create function valid_status(p uuid, s text) returns boolean
language sql stable security definer set search_path = public as $$
  select case when x.space_id is null then s in ('todo', 'in_progress', 'review', 'done')
    else exists (select 1 from space_columns c where c.space_id = x.space_id and c.key = s) end
  from projects x where x.id = p
$$;

drop policy add on tasks;
create policy add on tasks for insert to authenticated with check (
  in_project(project_id) and created_by = (select id from me()) and valid_status(project_id, status)
  and (assignee_id is null or on_project(project_id, assignee_id))
  and (parent_id is null or exists (select 1 from tasks p where p.id = tasks.parent_id and p.project_id = tasks.project_id and p.parent_id is null))
);
drop policy edit on tasks;
create policy edit on tasks for update to authenticated using (in_project(project_id))
  with check (in_project(project_id) and valid_status(project_id, status) and (assignee_id is null or on_project(project_id, assignee_id)));

alter table space_columns enable row level security;
create policy read on space_columns for select to authenticated using (in_space(space_id));
create policy add on space_columns for insert to authenticated with check (in_space(space_id) and key like 'c\_%');
create policy edit on space_columns for update to authenticated using (in_space(space_id)) with check (in_space(space_id));
-- only empty custom columns go
create policy remove on space_columns for delete to authenticated using (
  in_space(space_id) and key not in ('todo', 'done')
  and not exists (select 1 from tasks t join projects p on p.id = t.project_id where p.space_id = space_columns.space_id and t.status = space_columns.key)
);
revoke update on space_columns from anon, authenticated;
grant update (name, position) on space_columns to authenticated;
revoke all on space_columns from anon;

alter publication supabase_realtime add table space_columns;
