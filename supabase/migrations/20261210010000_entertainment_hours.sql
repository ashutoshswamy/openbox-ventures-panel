-- Entertainment hours: an office can give its entertainment staff (is_ent) their own timings and work days.
-- When ent_hours is on, office_for(emp) returns the office with those swapped in, and everything that judges
-- attendance reads it: late / early leave, overnight check-in dating, leave days, report due dates, absences (app).

alter table offices
  add column ent_hours      boolean not null default false,
  add column ent_work_start time    not null default '10:00',
  add column ent_work_end   time    not null default '19:00',
  add column ent_grace_min  int     not null default 15 check (ent_grace_min >= 0),
  add column ent_work_days  int[]   not null default '{1,2,3,4,5,6}'; -- ISO weekday 1=Mon..7=Sun

-- the employee's office as it applies to them (all nulls when they have no office)
create function office_for(emp uuid) returns offices
language plpgsql stable security definer set search_path = public as $$
declare o offices;
begin
  select f.* into o from offices f join employees e on e.office_id = f.id where e.id = emp;
  if o.id is not null and o.ent_hours and is_ent(emp) then
    o.work_start := o.ent_work_start; o.work_start_eff := o.ent_work_start;
    o.work_end := o.ent_work_end;     o.work_end_eff := o.ent_work_end;
    o.grace_min := o.ent_grace_min;
    o.work_days := o.ent_work_days;
  end if;
  return o;
end $$;

create function my_office() returns offices
language sql stable security definer set search_path = public as $$
  select office_for((select id from me()))
$$;

create or replace view attendance_report with (security_invoker = true) as
select a.*, e.full_name, e.email, e.office_id, e.department_id, o.name as office_name, o.timezone,
  (a.check_in_at at time zone o.timezone) > a.date + o.work_start_eff + make_interval(mins => o.grace_min) as late,
  (a.check_out_at at time zone o.timezone) < a.date + o.work_end_eff + case when o.work_end_eff <= o.work_start_eff then interval '1 day' else interval '0' end as early_leave,
  round(extract(epoch from a.check_out_at - a.check_in_at) / 3600.0, 2) as hours
from attendance a
join employees e on e.id = a.employee_id
left join lateral office_for(e.id) o on true;

create or replace function check_in(p_mode attendance_mode, p_lat float8 default null, p_lng float8 default null)
returns attendance language plpgsql security definer set search_path = public as $$
declare
  e employees := me();
  o offices;
  d float8;
  r attendance;
  sd date := my_today();
begin
  if e.id is null then raise exception 'Not an active employee'; end if;
  if my_role() = 'admin' then raise exception 'Admins don''t use attendance or leave'; end if;
  if p_mode = 'wfh' and e.work_mode = 'office' then
    raise exception 'Your account is set to in-office check-in. Ask an admin if you need to work from home.';
  end if;
  if exists (select 1 from attendance where employee_id = e.id and check_in_at > now() - interval '18 hours') then
    raise exception 'Already checked in today';
  end if;
  o := office_for(e.id);
  -- still inside yesterday's overnight shift → that working day
  if o.id is not null and o.work_end_eff <= o.work_start_eff and (now() at time zone o.timezone)::time < o.work_end_eff then
    sd := sd - 1;
  end if;
  if p_mode = 'office' then
    if o.id is null then raise exception 'No office assigned to you'; end if;
    if o.lat is null or o.lng is null then raise exception 'Office location not set. Ask an admin.'; end if;
    if p_lat is null or p_lng is null then raise exception 'Location is required for office check-in'; end if;
    d := distance_m(p_lat, p_lng, o.lat, o.lng);
    if d > o.radius_m then
      raise exception 'You are % m from %, must be within % m', round(d), o.name, o.radius_m;
    end if;
  end if;
  insert into attendance (employee_id, date, mode, check_in_lat, check_in_lng)
  values (e.id, sd, p_mode, p_lat, p_lng)
  returning * into r;
  return r;
exception when unique_violation then
  raise exception 'Already checked in today';
end $$;

-- working days (the employee's work_days minus holidays) in [s, e]
create or replace function leave_days(emp uuid, s date, e date, half boolean) returns numeric
language sql stable security definer set search_path = public as $$
  select (case when half then 0.5 else 1 end) * count(*)
  from generate_series(s, e, interval '1 day') g(d)
  join employees em on em.id = emp
  where extract(isodow from g.d)::int = any (coalesce((office_for(emp)).work_days, '{1,2,3,4,5}'))
    and not exists (select 1 from holidays h
                    where h.date = g.d::date and (h.office_id is null or h.office_id = em.office_id))
$$;

create or replace function reports_due_on(emp employees, d date) returns text[]
language plpgsql stable security definer set search_path = public as $$
declare
  o offices := office_for(emp.id);
  due text[] := '{}';
begin
  if o.id is null then return due; end if;
  if o.report_daily then due := array_append(due, 'daily'); end if;
  if o.report_weekly and last_workday(o, d, (date_trunc('week', d) + interval '6 days')::date) then due := array_append(due, 'weekly'); end if;
  if o.report_monthly and last_workday(o, d, (date_trunc('month', d) + interval '1 month' - interval '1 day')::date) then due := array_append(due, 'monthly'); end if;
  return due;
end $$;
