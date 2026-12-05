-- Holidays, birthdays and work anniversaries are announced twice: a week before and on the day (holidays: the day before).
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
  return posted;
end $$;
