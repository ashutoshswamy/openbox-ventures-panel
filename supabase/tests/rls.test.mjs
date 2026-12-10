// RLS smoke test against in-memory Postgres (PGlite). Run: npm run test:rls
// Stubs Supabase's auth.jwt() + authenticated role, applies schema.sql (and reset.sql), asserts access rules.
import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import fs from "node:fs";

const db = new PGlite();
await db.exec(`
  create role authenticated; create schema auth;
  create table auth._claims(sub text, role text);
  create function auth.jwt() returns jsonb language sql stable
    as $$ select jsonb_build_object('sub', sub, 'metadata', jsonb_build_object('role', role)) from auth._claims limit 1 $$;
  create publication supabase_realtime;
  -- like Supabase: API roles get table privileges by default; schema.sql narrows them
  create role anon;
  grant usage on schema public, auth to authenticated, anon;
  grant select on auth._claims to authenticated, anon;
  alter default privileges in schema public grant all on tables to authenticated, anon;`);
// reset → schema → reset → schema: both scripts must run cleanly on a used DB. Migrations run after schema, in name order.
const migrations = fs.readdirSync("supabase/migrations").sort().map((f) => fs.readFileSync(`supabase/migrations/${f}`, "utf8")).join("\n");
const schema = fs.readFileSync("supabase/schema.sql", "utf8") + "\n" + migrations;
const reset = fs.readFileSync("supabase/reset.sql", "utf8");
await db.exec(schema);
await db.exec(reset);
await db.exec(schema);
await db.exec(`
  insert into offices(id, name) values
    ('00000000-0000-0000-0000-00000000000a', 'Pune'),
    ('00000000-0000-0000-0000-00000000000b', 'Mumbai');
  insert into employees(email, full_name, office_id, clerk_user_id) values
    ('a@x.com',  'Admin', null, 'u_admin'),
    ('m@x.com',  'Mgr',   '00000000-0000-0000-0000-00000000000a', 'u_mgr'),
    ('e1@x.com', 'E1',    '00000000-0000-0000-0000-00000000000a', 'u_e1'),
    ('e2@x.com', 'E2',    '00000000-0000-0000-0000-00000000000b', 'u_e2');
  insert into attendance(employee_id, date, mode) select id, current_date, 'office' from employees;
  insert into employees(email, full_name, office_id, clerk_user_id) values ('h@x.com', 'HR', '00000000-0000-0000-0000-00000000000a', 'u_hr');
  update employees set role = case email when 'a@x.com' then 'admin' when 'm@x.com' then 'manager' when 'h@x.com' then 'hr' else 'employee' end;
  insert into departments(id, office_id, name) values ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-00000000000a', 'Ops');
  update employees set department_id = '00000000-0000-0000-0000-0000000000d1' where email in ('m@x.com', 'e1@x.com');
  insert into leave_types(name) values ('Casual');
  insert into leave_requests(employee_id, leave_type_id, start_date, end_date, days)
    select e.id, t.id, current_date, current_date, 1 from employees e, leave_types t where t.name = 'Casual' and e.email in ('e1@x.com', 'm@x.com');`);

// role = Clerk publicMetadata.role carried in the JWT
const roles = { u_admin: "admin", u_mgr: "manager", u_e1: "employee", u_e2: "employee", u_hr: "hr" };
async function as(sub, sql, role = roles[sub] ?? null) {
  await db.exec(`reset role; delete from auth._claims; insert into auth._claims values ('${sub}', ${role ? `'${role}'` : "null"}); set role authenticated;`);
  try {
    return (await db.query(sql)).rows.map((r) => Object.values(r)[0]).join(",");
  } catch {
    return "ERR";
  }
}

const att = "select e.email from attendance a join employees e on e.id = a.employee_id order by 1";
assert.equal(await as("u_e1", att), "e1@x.com");
assert.equal(await as("u_mgr", att), "e1@x.com,m@x.com");
assert.equal(await as("u_admin", att), "a@x.com,e1@x.com,e2@x.com,m@x.com");
assert.equal(await as("u_nobody", att), "");
assert.equal(await as("u_nobody", "select email from employees"), "");
assert.equal(await as("u_nobody", att, "admin"), "", "admin claim without employee row = nothing");
assert.equal(await as("u_e1", att, null), "", "no role assigned = no access");
assert.equal(await as("u_e1", "select count(*) from employees", null), "0");

assert.equal(await as("u_e1", "insert into attendance(employee_id, date, mode) select id, current_date + 1, 'wfh' from employees where email = 'e1@x.com'"), "ERR");
assert.equal(await as("u_e1", "update offices set name = 'x' returning name"), "");
assert.equal(await as("u_e1", "insert into leave_types(name) values ('Free')"), "ERR");

const apply = (status) =>
  `insert into leave_requests(employee_id, leave_type_id, start_date, end_date, days, status)
   select e.id, t.id, current_date, current_date, 1, '${status}' from employees e, leave_types t where e.email = 'e1@x.com' returning status`;
assert.equal(await as("u_e1", apply("approved")), "ERR");
assert.equal(await as("u_e1", apply("pending")), "ERR", "inserts only via apply_leave()");

// two-step review: manager → manager_approved → HR final; all via review_leave()
const review = (email, ok = true) =>
  `select review_leave((select id from leave_requests where status in ('pending', 'manager_approved') and employee_id = (select id from employees where email = '${email}') limit 1), ${ok})`;
const lstatus = (email) => `select status from leave_requests where employee_id = (select id from employees where email = '${email}') limit 1`;
assert.equal(await as("u_e1", "update leave_requests set status = 'approved' returning status"), "ERR", "no direct updates");
assert.equal(await as("u_mgr", "update leave_requests set status = 'approved' returning status"), "ERR", "no direct updates, even for managers");
assert.equal(await as("u_e1", review("e1@x.com")), "ERR", "employee can't review");
assert.equal(await as("u_e2", review("e1@x.com")), "ERR", "other office can't review");
assert.equal(await as("u_mgr", review("m@x.com")), "ERR", "manager must not self-approve");
assert.equal(await as("u_hr", review("e1@x.com")), "ERR", "HR waits for the manager when the office has one");
assert.equal(await as("u_mgr", review("e1@x.com")), "");
assert.equal(await as("u_e1", lstatus("e1@x.com")), "manager_approved");
assert.equal(await as("u_mgr", review("e1@x.com")), "ERR", "manager can't finalize");
assert.equal(await as("u_hr", review("e1@x.com")), "");
assert.equal(await as("u_e1", lstatus("e1@x.com")), "approved");
assert.equal(await as("u_hr", review("e1@x.com")), "ERR", "already reviewed");
assert.equal(await as("u_hr", review("m@x.com")), "", "HR finalizes a manager's leave directly");
assert.equal(await as("u_mgr", lstatus("m@x.com")), "approved");

// branch head: whole office (all departments); manager: own department only
roles.u_bh = "branch_head"; roles.u_e3 = "employee";
await db.exec(`reset role;
  insert into departments(id, office_id, name) values ('00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-00000000000a', 'Sales');
  insert into employees(email, full_name, office_id, department_id, clerk_user_id, role) values
    ('e3@x.com', 'E3', '00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000000d2', 'u_e3', 'employee'),
    ('b@x.com',  'BH', '00000000-0000-0000-0000-00000000000a', null, 'u_bh', 'branch_head');
  insert into leave_requests(employee_id, leave_type_id, start_date, end_date, days)
    select e.id, t.id, current_date + 1, current_date + 1, 1 from employees e, leave_types t where t.name = 'Casual' and e.email in ('e3@x.com', 'm@x.com', 'b@x.com');`);
const manages = (email) => `select manages(id) from employees where email = '${email}'`;
assert.equal(await as("u_mgr", manages("e1@x.com")), "true", "manager: own department");
assert.equal(await as("u_mgr", manages("e3@x.com")), "false", "manager: not other departments");
assert.equal(await as("u_bh", manages("e3@x.com")), "true", "branch head: every department");
assert.equal(await as("u_bh", manages("m@x.com")), "true");
assert.equal(await as("u_bh", manages("e2@x.com")), "false", "branch head: not other offices");
assert.equal(await as("u_mgr", review("e3@x.com")), "ERR", "manager can't review other departments");
assert.equal(await as("u_hr", review("e3@x.com")), "ERR", "HR waits for the branch head");
assert.equal(await as("u_bh", review("e3@x.com")), "");
assert.equal(await as("u_e3", lstatus("e3@x.com")), "manager_approved");
assert.equal(await as("u_bh", review("e3@x.com")), "ERR", "branch head can't finalize");
assert.equal(await as("u_hr", review("e3@x.com")), "");
assert.equal(await as("u_hr", review("m@x.com")), "ERR", "manager leave now waits for the branch head");
assert.equal(await as("u_mgr", review("m@x.com")), "ERR");
assert.equal(await as("u_bh", review("m@x.com")), "");
assert.equal(await as("u_hr", review("m@x.com")), "");
assert.equal(await as("u_bh", review("b@x.com")), "ERR", "branch head must not self-approve");
assert.equal(await as("u_mgr", review("b@x.com")), "ERR");
assert.equal(await as("u_hr", review("b@x.com")), "", "HR finalizes a branch head's leave directly");
await db.exec(`reset role;
  delete from leave_requests where employee_id in (select id from employees where email in ('e3@x.com', 'b@x.com')) or start_date = current_date + 1;
  delete from employees where email in ('e3@x.com', 'b@x.com');`);

assert.equal(await as("u_e1", "insert into channels(name, type, created_by) select 'c', 'group', id from employees where email = 'e1@x.com' returning name"), "c");

// ── attendance RPCs ──
await db.exec(`reset role;
  update offices set lat = 18.5204, lng = 73.8567, radius_m = 200;
  update employees set work_mode = 'wfh' where email = 'e2@x.com';
  delete from attendance;`);
const err = async (sub, sql) => {
  await as(sub, "select 1");
  try { await db.query(sql); return "ok"; } catch (e) { return e.message; }
};
assert.match(await err("u_e1", "select check_in('office')"), /Location is required/);
assert.match(await err("u_e1", "select check_in('office', 18.5300, 73.8567)"), /must be within 200 m/); // ~1 km away
assert.equal(await err("u_e1", "select check_in('office', 18.5210, 73.8567)"), "ok"); // ~70 m away
assert.match(await err("u_e1", "select check_in('office', 18.5210, 73.8567)"), /Already checked in/);
assert.match(await err("u_e1", "select check_in('wfh')"), /in-office check-in/, "office-mode staff can't check in from home");
assert.equal(await err("u_e2", "select check_in('wfh')"), "ok");
assert.equal(await err("u_e1", "select check_out()"), "ok");
assert.match(await err("u_e1", "select check_out()"), /No open check-in/);
assert.equal(await as("u_e1", "select mode from attendance_report"), "office");

// ── leave RPCs ──
await db.exec(`reset role;
  delete from leave_requests;
  update leave_types set yearly_quota = 2, accrual = 'yearly', allow_half_day = true;
  update offices set work_days = '{1,2,3,4,5,6,7}';
  insert into holidays(date, name) values ('2030-01-02', 'Test holiday');`);
const typeId = await as("u_admin", "select id from leave_types where name = 'Casual'");
const y = new Date().getFullYear();
const leave = (s, e, half = false) => `select days from apply_leave('${typeId}', '${s}', '${e}', ${half})`;
assert.equal(await as("u_e1", "select leave_days((select id from employees where email = 'e1@x.com'), '2030-01-01', '2030-01-03', false)"), "2", "holiday excluded");
assert.equal(await as("u_e1", leave(`${y}-12-01`, `${y}-12-01`, true)), "0.5");
// paid leave: one request a month, one day at most; more → LOP / WFH (unpaid)
assert.match(await err("u_e1", leave(`${y}-12-02`, `${y}-12-02`)), /Only one paid leave is allowed per month/);
assert.match(await err("u_e1", leave(`${y}-11-10`, `${y}-11-14`)), /limited to 1 day per request/);
const lopId = await as("u_admin", "select id from leave_types where name = 'LOP'");
assert.match(await err("u_e1", `select apply_leave('${lopId}', '${y}-12-01', '${y}-12-01', false)`), /Overlaps/);
assert.equal(await as("u_e1", leave(`${y}-11-10`, `${y}-11-10`)), "1.0");
assert.equal(await as("u_e1", "select balance from leave_balances where name = 'Casual'"), "2.0", "pending not deducted from balance");
assert.equal(await as("u_e2", "select count(distinct employee_id) from leave_balances"), "1", "only own balance");
assert.equal(await err("u_e1", `select cancel_leave((select id from leave_requests where start_date = '${y}-11-10'))`), "ok");
assert.match(await err("u_e2", `select cancel_leave((select id from leave_requests where start_date = '${y}-12-01'))`), /Only your own/);
assert.equal(await as("u_mgr", review("e1@x.com")), "");
assert.equal(await as("u_e1", "select pending from leave_balances where name = 'Casual'"), "0.5", "manager_approved still counts as pending");
assert.equal(await as("u_hr", review("e1@x.com")), "");
assert.match(await err("u_e1", `select close_year(${y})`), /Admins only/);
assert.equal(await err("u_admin", `select close_year(${y})`), "ok");
await db.exec("reset role");
assert.equal((await db.query(`select count(*) filter (where cf.days > 0)::int n from leave_carry_forward cf join employees e on e.id = cf.employee_id where e.email = 'e1@x.com'`)).rows[0].n, 0, "no carry forward");

// ── attendance regularization: 5/month, HR approves ──
const reg = (d) => `select request_regularization('${d}', 'office', '09:30', '18:30', 'forgot to check in')`;
for (let d = 1; d <= 5; d++) assert.equal(await err("u_e1", reg(`${y - 1}-03-0${d}`)), "ok");
assert.match(await err("u_e1", reg(`${y - 1}-03-09`)), /limit reached: 5 per month/);
assert.equal(await err("u_e1", reg(`${y - 1}-04-01`)), "ok", "limit is per month");
assert.match(await err("u_e1", reg(`${y - 1}-04-01`)), /already have/);
assert.match(await err("u_e1", reg(`${y + 1}-01-01`)), /future/);
assert.equal(await as("u_e2", "select count(*) from regularizations"), "0", "others' requests hidden");
assert.equal(await as("u_e1", "insert into regularizations(employee_id, date, mode, check_in_at, check_out_at, reason) select employee_id, date + 100, mode, check_in_at, check_out_at, 'x' from regularizations limit 1 returning id"), "ERR", "no direct insert");
const regId = await as("u_e1", `select id from regularizations where date = '${y - 1}-03-01'`);
assert.match(await err("u_mgr", `select review_regularization('${regId}', true)`), /Only HR/);
assert.match(await err("u_e1", `select review_regularization('${regId}', true)`), /Only HR/);
assert.equal(await err("u_hr", `select review_regularization('${regId}', true)`), "ok");
assert.match(await err("u_hr", `select review_regularization('${regId}', false)`), /already reviewed/);
assert.equal(await as("u_e1", `select mode from attendance where date = '${y - 1}-03-01'`), "office", "approval writes attendance");
await db.exec("reset role");

// ── chat ──
await db.exec(`reset role; insert into departments(office_id, name) values ('00000000-0000-0000-0000-00000000000a', 'Eng');
  update employees set department_id = (select id from departments where name = 'Eng') where email in ('e1@x.com', 'm@x.com');`);
assert.equal(await as("u_e1", "select name from my_channels() where type = 'department'"), "Eng", "dept channel auto + implicit member");
assert.equal(await as("u_e2", "select count(*) from my_channels() where type = 'department'"), "0");
await as("u_admin", "update departments set name = 'Engineering' where name = 'Eng' returning id");
assert.equal(await as("u_e1", "select name from my_channels() where type = 'department'"), "Engineering", "dept rename renames its channel");
await as("u_admin", "update departments set name = 'Eng' where name = 'Engineering' returning id");
const dm = await as("u_e1", "select dm_with((select id from employees where email = 'e2@x.com'))");
assert.equal(await as("u_e2", "select dm_with((select id from employees where email = 'e1@x.com'))"), dm, "DM reused");
assert.equal(await err("u_e1", `insert into messages(channel_id, sender_id, body) values ('${dm}', (select id from employees where email = 'e1@x.com'), 'hi')`), "ok");
assert.equal(await as("u_e2", "select name || ':' || unread from my_channels() where type = 'dm'"), "E1:1");
assert.equal(await as("u_mgr", `select count(*) from messages where channel_id = '${dm}'`), "0", "non-members can't read");
assert.match(await err("u_mgr", `insert into messages(channel_id, sender_id, body) values ('${dm}', (select id from employees where email = 'm@x.com'), 'x')`), /row-level security/);

const mid = `(select id from messages where channel_id = '${dm}' limit 1)`;
assert.equal(await err("u_e2", `insert into message_reactions(message_id, employee_id, emoji) values (${mid}, (select id from employees where email = 'e2@x.com'), '👍')`), "ok", "member reacts");
assert.match(await err("u_mgr", `insert into message_reactions(message_id, employee_id, emoji) values (${mid}, (select id from employees where email = 'm@x.com'), '👍')`), /row-level security/, "non-member can't react");
assert.equal(await as("u_mgr", "select count(*) from message_reactions"), "0", "non-members can't read reactions");

// ── no chatting with admins ──
await db.exec("reset role; update employees set role = 'admin' where email = 'a@x.com'");
const adminId = (await db.query("select id from employees where email = 'a@x.com'")).rows[0].id;
assert.match(await err("u_e1", `select dm_with('${adminId}')`), /Admins can't be messaged/);
// admins: one-to-one with anyone; the employee can then reply and see who it is
const adminDm = await as("u_admin", `select dm_with((select id from employees where email = 'e1@x.com'))`);
assert.equal(await as("u_e1", `select dm_with('${adminId}')`), adminDm, "employee reaches existing admin DM");
assert.equal(await as("u_e1", `select name from my_channels() where id = '${adminDm}'`), "Admin", "admin name visible to DM peer");
assert.equal(await as("u_e2", `select count(*) from employees where id = '${adminId}'`), "0", "admin still hidden from others");
assert.equal(await err("u_e1", `insert into messages (channel_id, sender_id, body) values ('${adminDm}', (select id from employees where email = 'e1@x.com'), 'hi')`), "ok");
const grp = await as("u_e1", "insert into channels(name, type, created_by) select 'g', 'group', id from employees where email = 'e1@x.com' returning id");
assert.match(await err("u_e1", `insert into channel_members(channel_id, employee_id) values ('${grp}', '${adminId}')`), /row-level security/);

// ── admins are anonymous: invisible to everyone but admins (and people they DM'd, e1 above) ──
for (const u of ["u_e2", "u_mgr", "u_hr"]) assert.equal(await as(u, "select count(*) from employees where role = 'admin'"), "0", `${u} can't see admins`);
assert.equal(await as("u_admin", "select count(*) from employees where role = 'admin'"), "1");
assert.equal(await err("u_e1", `insert into channel_members(channel_id, employee_id) select '${grp}', id from employees where email in ('e1@x.com', 'e2@x.com')`), "ok");

// ── calls: members only, functions only ──
const room = "abcdef123456";
assert.equal(await err("u_mgr", `select start_call('${grp}', '${room}')`), "Not allowed", "non-member can't start");
assert.equal(await err("u_e1", `select start_call('${grp}', 'bad')`) === "ok", false, "room format checked");
assert.equal(await err("u_e1", `select start_call('${grp}', '${room}')`), "ok");
assert.equal(await err("u_e2", `select call_ping('${room}')`), "ok");
assert.equal(await err("u_e2", `select call_ping('${room}')`), "ok", "re-ping = heartbeat");
assert.equal(await as("u_e1", "select count(*) from call_participants"), "2");
assert.equal(await as("u_mgr", "select count(*) from calls"), "0", "non-members see no calls");
assert.equal(await err("u_mgr", `select call_ping('${room}')`), "Not allowed");
assert.match(await err("u_e1", `insert into calls(channel_id, room) values ('${grp}', '000000000000')`), /permission denied/);
assert.match(await err("u_e1", "update call_participants set last_seen_at = now() + interval '1 day'"), /permission denied/);
assert.equal(await err("u_e2", `select end_call('${room}')`), "ok");
assert.equal(await as("u_e1", "select ended_at is not null from calls"), "true");

// ── issues ──
const report = (sub, extra = "") =>
  as(sub, `insert into issues(employee_id, subject, body${extra ? ", status" : ""}) select id, 'VPN down', 'Cannot connect'${extra} from employees where clerk_user_id = '${sub}' returning subject`);
assert.equal(await report("u_e1"), "VPN down");
assert.equal(await report("u_mgr"), "VPN down");
assert.equal(await report("u_e1", ", 'resolved'"), "ERR", "can't file as resolved");
assert.equal(await as("u_e1", "select count(*) from issues"), "1", "own issues only");
assert.equal(await as("u_mgr", "select count(*) from issues"), "1", "managers don't see others' issues");
assert.equal(await as("u_admin", "select count(*) from issues"), "2");
assert.equal(await as("u_e1", "update issues set status = 'resolved' returning status"), "", "reporter can't resolve");
assert.equal(await as("u_admin", "update issues set status = 'resolved', admin_note = 'fixed' returning status"), "resolved,resolved");

// ── projects ──
const proj = (sub, name) => as(sub, `insert into projects(name, created_by) select '${name}', id from me() returning name`);
const member = (sub, email) => as(sub, `insert into project_members(project_id, employee_id) select p.id, e.id from projects p, employees e where p.name = 'P1' and e.email = '${email}' returning 1`);
const task = (sub) => as(sub, `insert into tasks(project_id, title, created_by) select p.id, 'T', (select id from me()) from projects p where p.name = 'P1' returning title`);
const assign = (sub, email, title = "T") => as(sub, `insert into task_assignees(task_id, employee_id) select t.id, e.id from tasks t, employees e where t.title = '${title}' and t.parent_id is null and e.email = '${email}' returning 1`);
assert.equal(await proj("u_e1", "E1P"), "ERR", "employees can't create projects");
assert.equal(await proj("u_mgr", "P1"), "P1", "manager creates");
assert.equal(await member("u_mgr", "e1@x.com"), "1", "manager adds own team");
assert.equal(await member("u_mgr", "e2@x.com"), "ERR", "not people from other offices");
assert.equal(await member("u_mgr", "a@x.com"), "", "admins are invisible, so never members");
assert.equal(await member("u_e1", "h@x.com"), "ERR", "members can't add members");
assert.equal(await as("u_e1", "select name from projects"), "P1", "member sees project");
assert.equal(await as("u_e2", "select count(*) from projects"), "0", "outsider sees nothing");
assert.equal(await as("u_admin", "select count(*) from projects"), "1", "admin sees all");
assert.equal(await task("u_e1"), "T", "member adds a task");
assert.equal(await assign("u_e1", "m@x.com"), "1", "member assigns the owner");
assert.equal(await assign("u_e1", "e2@x.com"), "ERR", "assignee must be on the project");
assert.equal(await task("u_e2"), "", "outsider can't even see the project");
assert.equal(await as("u_e1", "update tasks set status = 'done' returning status"), "done", "member moves task");
assert.equal(await as("u_e1", "update tasks set status = 'nope' returning status"), "ERR", "status checked");
assert.equal(await as("u_e1", "update tasks set project_id = project_id returning title"), "ERR", "tasks can't move projects");
assert.equal(await as("u_e2", "update tasks set status = 'todo' returning status"), "", "outsider can't edit");
assert.equal(await as("u_e1", "insert into task_comments(task_id, author_id, body) select t.id, (select id from me()), 'hi' from tasks t returning body"), "hi");
assert.equal(await as("u_e2", "select count(*) from task_comments"), "0");
assert.equal(await as("u_mgr", "delete from task_comments returning body"), "", "only the author deletes a comment");
const comment = (body, path) => as("u_e1", `insert into task_comments(task_id, author_id, body, attachment_path) select t.id, (select id from me()), ${body}, ${path} from tasks t returning 1`);
assert.equal(await comment("null", "(select id from me())::text || '/f/a.pdf'"), "1", "file-only comment with own upload");
assert.equal(await comment("null", "'someone-else/f/a.pdf'"), "ERR", "can't reference others' uploads");
assert.equal(await comment("' '", "null"), "ERR", "empty comment");
const sub = (parent) => as("u_e1", `insert into tasks(project_id, parent_id, title, created_by) select project_id, id, 'S', (select id from me()) from tasks where ${parent} returning title`);
assert.equal(await sub("parent_id is null"), "S", "subtask");
assert.equal(await sub("parent_id is not null"), "ERR", "one level only");
await db.exec(`reset role; insert into projects(id, name) values ('00000000-0000-0000-0000-0000000000f2', 'Other');`);
assert.equal(await as("u_admin", "insert into tasks(project_id, parent_id, title, created_by) select '00000000-0000-0000-0000-0000000000f2', id, 'X', null from tasks where parent_id is null returning title"), "ERR", "parent in the same project only");
assert.equal(await as("u_e1", "update tasks set parent_id = null returning title"), "ERR", "can't re-parent");
await db.exec("reset role; delete from projects where name = 'Other';");
// triggers: notifications + activity
const e1 = "(select id from employees where email = 'e1@x.com')";
assert.equal(await as("u_mgr", "update tasks set status = 'todo' where parent_id is null returning 1"), "1");
assert.equal(await assign("u_mgr", "e1@x.com"), "1", "second assignee");
assert.equal(await as("u_e1", "select count(*) from task_assignees"), "2", "several assignees");
assert.equal(await as("u_e1", "select count(*) from notifications where body = 'Mgr assigned you \"T\"'"), "1", "assignee notified");
assert.equal(await as("u_e1", "select count(*) from notifications where body like 'E1 %'"), "0", "never notified of own actions");
assert.equal(await as("u_e1", "insert into notifications(employee_id, body) select id, 'x' from me() returning 1"), "ERR", "only triggers write notifications");
assert.equal(await as("u_mgr", "insert into task_comments(task_id, author_id, body) select t.id, (select id from me()), 'see @E1 pls' from tasks t where parent_id is null returning 1"), "1");
assert.equal(await as("u_e1", "select string_agg(body, '|') from notifications where body like '%on \"T\"' or body like '%commented%'"), 'Mgr mentioned you on "T"', "mention, not a second 'commented'");
assert.equal(await as("u_e2", "select count(*) from notifications"), "0");
assert.match(await as("u_e1", "update notifications set read_at = now() returning 1"), /^1(,1)*$/, "mark read");
assert.equal(await as("u_e1", "update notifications set body = 'x' returning 1"), "ERR", "only read_at changes");
assert.match(await as("u_e1", "select string_agg(kind, ',' order by created_at, kind) from task_activity"), /created.*assignee/, "activity recorded");
assert.equal(await as("u_e2", "select count(*) from task_activity"), "0", "activity: project members only");
assert.equal(await as("u_e1", "insert into task_activity(task_id, kind) select id, 'created' from tasks returning 1"), "ERR", "activity: triggers only");
await db.exec(`reset role; delete from auth._claims; update tasks set due_on = (now() at time zone 'Asia/Kolkata')::date where parent_id is null; select daily_reminders(); select daily_reminders();`); // cron: no signed-in user
assert.equal(await as("u_e1", "select count(*) from notifications where body = 'Due today: \"T\"'"), "1", "due reminder, once");
assert.equal(await as("u_e1", "update tasks set position = 1 where parent_id is null returning 1"), "1", "card order is editable");
console.log("notification checks passed");
assert.equal(await as("u_e1", "delete from projects returning name"), "", "only the owner deletes the project");
assert.equal(await as("u_e1", "delete from project_members returning 1"), "1", "member can leave");
assert.equal(await as("u_e1", "select count(*) from tasks"), "0", "left = no access");
assert.equal(await as("u_mgr", "delete from projects returning name"), "P1", "owner deletes");
assert.equal(await as("u_admin", "select count(*) from tasks"), "0", "tasks go with it");
await db.exec(`reset role; insert into projects(id, name) values ('00000000-0000-0000-0000-0000000000f1', 'Raw');`);
assert.equal(await as("u_e2", "insert into tasks(project_id, title, created_by) select '00000000-0000-0000-0000-0000000000f1', 'x', id from me() returning title"), "ERR", "outsider blocked by policy");
await db.exec("reset role; delete from projects;");
console.log("project checks passed");

// ── admins aren't employees ──
assert.match(await err("u_admin", "select check_in('wfh')"), /Admins don't use attendance/);
assert.match(await err("u_admin", `select apply_leave('${typeId}', '${y}-12-20', '${y}-12-20', false)`), /Admins don't use attendance/);

// ── onboarding profiles: own + admin only ──
await db.exec(`reset role; insert into employee_profiles(employee_id, date_of_birth, phone, current_address, emergency_name, emergency_relation, emergency_phone)
  select id, '1995-05-05', '9999999999', 'Pune', 'Mom', 'Mother', '8888888888' from employees where email in ('e1@x.com', 'e2@x.com')`);
assert.equal(await as("u_e1", "select count(*) from employee_profiles"), "1", "own profile only");
assert.equal(await as("u_mgr", "select count(*) from employee_profiles"), "0", "managers can't read personal details");
assert.equal(await as("u_admin", "select count(*) from employee_profiles"), "2");
assert.equal(await as("u_e1", "update employee_profiles set phone = '1' returning phone"), "1");
assert.equal(await as("u_e1", "insert into employee_profiles(employee_id, date_of_birth, phone, current_address, emergency_name, emergency_relation, emergency_phone) select id, '1990-01-01', 'x', 'x', 'x', 'x', 'x' from employees where email = 'm@x.com'"), "ERR");

// ── Announcements channel ──
const annId = await as("u_admin", "select id from channels where announcements");
const post = (sub) => `insert into messages(channel_id, sender_id, body) select '${annId}', id, 'hello all' from employees where clerk_user_id = '${sub}' returning body`;
assert.equal(await as("u_e1", post("u_e1")), "ERR", "employees can't post announcements");
assert.equal(await as("u_mgr", post("u_mgr")), "hello all", "managers post announcements");
assert.equal(await as("u_admin", post("u_admin")), "hello all");
assert.match(await as("u_e2", `select body from messages where channel_id = '${annId}'`), /New office: Pune.*hello all/, "everyone reads, incl. automated posts");
assert.equal(await as("u_e2", "select name from my_channels() limit 1"), "Announcements", "pinned first");
assert.equal(await as("u_e1", `insert into channel_members(channel_id, employee_id) select '${annId}', id from employees where email = 'e1@x.com' returning channel_id`), annId, "read marker row");
await db.exec("reset role; insert into holidays(date, name) values ('2031-01-26', 'Republic Day')");
assert.match(await as("u_e1", `select body from messages where channel_id = '${annId}' and sender_id is null`), /Holiday added: Republic Day on Sunday, 26 Jan 2031/);
await db.exec(`reset role; insert into employees(email, full_name, joined_on) values ('new@x.com', 'Neha New', current_date), ('old@x.com', 'Olu Old', null);
  update employees set role = 'employee' where email in ('new@x.com', 'old@x.com');`);
assert.equal(await as("u_e1", `select count(*) from messages where channel_id = '${annId}' and body like 'Please welcome%'`), "1", "only recent joiners welcomed");
assert.equal(await as("u_e1", `delete from messages where channel_id = '${annId}' returning id`), "", "employees can't delete");
assert.equal(await as("u_mgr", `delete from messages where channel_id = '${annId}' and sender_id is null returning id`), "", "managers can't delete others' posts");
assert.notEqual(await as("u_mgr", `delete from messages where channel_id = '${annId}' and sender_id = (select id from employees where email = 'm@x.com') returning id`), "", "managers delete own posts");
assert.notEqual(await as("u_admin", `delete from messages where channel_id = '${annId}' and sender_id is null returning id`), "");

// org chart: reports_to cycle guard + deactivated visibility
await db.exec(`reset role; insert into employees(email, full_name, office_id, department_id, active)
  select 'gone@x.com', 'Gone', '00000000-0000-0000-0000-00000000000a', department_id, false from employees where email = 'm@x.com'`);
assert.equal(await as("u_e1", "select count(*) from employees where email = 'gone@x.com'"), "0", "employees don't see deactivated");
assert.equal(await as("u_mgr", "select count(*) from employees where email = 'gone@x.com'"), "1", "manager sees own-department deactivated");
assert.equal(await as("u_hr", "select count(*) from employees where email = 'gone@x.com'"), "1", "HR sees own-office deactivated");
assert.equal(await as("u_e2", "select count(*) from employees where email = 'gone@x.com'"), "0", "other office can't");
assert.equal(await as("u_admin", "select count(*) from employees where email = 'gone@x.com'"), "1");
await db.exec(`reset role; update employees set reports_to = (select id from employees where email = 'm@x.com') where email = 'e1@x.com'`);
assert.equal(await err("u_admin", `update employees set reports_to = (select id from employees where email = 'e1@x.com') where email = 'm@x.com'`), "Reporting line would form a cycle", "2-cycle rejected");
assert.equal(await err("u_admin", `update employees set reports_to = id where email = 'm@x.com'`), "Reporting line would form a cycle", "self-report rejected");
assert.equal(await as("u_e1", `update employees set reports_to = null where email = 'e1@x.com' returning id`), "", "employees can't edit reporting lines");
await db.exec(`reset role; update employees set reports_to = null; delete from employees where email = 'gone@x.com'`);

// ── holiday import + daily reminders ──
{
  const rows = `'[{"date":"2032-01-01","name":"NY","office_id":null},{"date":"2032-01-01","name":"NY","office_id":null},{"date":"2031-01-26","name":"Republic Day","office_id":null},{"date":"2032-02-02","name":"Local","office_id":"00000000-0000-0000-0000-00000000000a"}]'::jsonb`;
  assert.equal(await as("u_e1", `select import_holidays(${rows})`), "ERR", "employees can't import");
  assert.equal(await as("u_mgr", `select import_holidays(${rows})`), "ERR", "managers can't import");
  assert.equal(await as("u_nobody", `select import_holidays(${rows})`, null), "ERR");
  const before = await as("u_e1", `select count(*) from messages where channel_id = '${annId}'`);
  assert.equal(await as("u_admin", `select import_holidays(${rows})`), "2", "dupes (in batch and existing) skipped");
  assert.equal(await as("u_e1", `select count(*) from messages where channel_id = '${annId}'`), String(Number(before) + 1), "one summary post, not one per row");
  assert.equal(await as("u_admin", `select import_holidays(${rows})`), "0", "re-import inserts nothing");
  assert.equal(await as("u_e1", `select count(*) from messages where channel_id = '${annId}'`), String(Number(before) + 1), "no post when nothing new");
  assert.equal(await as("u_admin", `select import_holidays('[{"date":"2032-03-03","name":"X"},{"date":"bad","name":"Y"}]'::jsonb)`), "ERR");
  assert.equal(await as("u_admin", `select count(*) from holidays where name = 'X'`), "0", "all-or-nothing");

  // reminders
  assert.equal(await as("u_admin", "select daily_reminders()"), "ERR", "server-only");
  assert.equal(await as("u_e1", "select daily_reminders()"), "ERR");
  await db.exec(`reset role;
    update employee_profiles set date_of_birth = (now() at time zone 'Asia/Kolkata')::date - interval '30 years' where employee_id = (select id from employees where email = 'e1@x.com');
    update employees set joined_on = (now() at time zone 'Asia/Kolkata')::date - interval '2 years' where email = 'e2@x.com';
    update employee_profiles set date_of_birth = (now() at time zone 'Asia/Kolkata')::date + 7 - interval '25 years' where employee_id = (select id from employees where email = 'e2@x.com');
    insert into holidays(date, name) values ((now() at time zone 'Asia/Kolkata')::date + 1, 'Tomorrow Day'), ((now() at time zone 'Asia/Kolkata')::date + 7, 'Next Week Day');`);
  const n = Number((await db.query("select daily_reminders() as n")).rows[0].n);
  assert.equal(n, 5, "birthday + anniversary + holiday eve + holiday a week out + birthday a week out");
  assert.equal((await db.query("select daily_reminders() as n")).rows[0].n, 0, "idempotent per day");
  const msgs = (await db.query("select body from messages where sender_id is null and (body like 'Happy birthday%' or body like 'Congratulations%' or body like 'Reminder:%' or body like 'Heads up:%')")).rows.map((r) => r.body).join("|");
  assert.match(msgs, /Happy birthday, E1!/);
  assert.match(msgs, /Congratulations E2 on 2 years/);
  assert.match(msgs, /Reminder: tomorrow is Tomorrow Day/);
  assert.match(msgs, /Heads up: Next Week Day is in one week/);
  assert.match(msgs, /Heads up: E2's birthday is in one week/);
  assert.ok(!/\d{4}/.test(msgs.split("|").find((m) => m.startsWith("Happy"))), "no age/year in birthday post");
  assert.equal((await db.query("select reminder_match('2024-02-29', '2031-02-28') a, reminder_match('2024-02-29', '2032-02-28') b, reminder_match('2024-02-29', '2032-02-29') c")).rows[0].a, true, "Feb 29 -> Feb 28 on non-leap years");
  const m = (await db.query("select reminder_match('2024-02-29', '2032-02-28') b, reminder_match('2024-02-29', '2032-02-29') c")).rows[0];
  assert.deepEqual([m.b, m.c], [false, true], "leap years keep Feb 29");
}

// ── payroll: salary privacy, sheet flow, role gates ──
const e2 = "(select id from employees where email = 'e2@x.com')";
assert.equal(await err("u_hr", `select add_salary(${e1}, 600000, '2026-04-01', 'joining')`), "ok");
assert.equal(await err("u_hr", `select add_salary(${e1}, 660000, '2026-10-01', 'increment')`), "ok");
assert.match(await err("u_hr", `select add_salary(${e2}, 600000, '2026-04-01')`), /Not allowed/, "HR only own office");
assert.match(await err("u_mgr", `select add_salary(${e1}, 1, '2026-04-02')`), /Not allowed/, "managers can't");
assert.match(await err("u_e1", `select add_salary(${e1}, 1, '2026-04-02')`), /Not allowed/);
assert.equal(await err("u_admin", `select add_salary(${e2}, 900000, '2026-04-01')`), "ok");
assert.equal(await as("u_e1", "select count(*) from employee_salaries"), "2", "own salary only");
assert.equal(await as("u_e2", "select count(*) from employee_salaries"), "1");
assert.equal(await as("u_mgr", "select count(*) from employee_salaries"), "0", "managers can't read salaries");
assert.equal(await as("u_hr", "select count(*) from employee_salaries"), "2", "HR sees own office only");
assert.equal(await as("u_admin", "select count(*) from employee_salaries"), "3");
assert.equal(await as("u_e1", `update employee_salaries set annual_ctc = 1 returning id`), "ERR", "no direct writes");
assert.equal(await as("u_e1", `insert into employee_salaries(employee_id, annual_ctc, effective_from) select ${e1}, 9, '2026-01-01' returning id`), "ERR");
// bank details
assert.equal(await err("u_e1", `select save_bank_details(${e1}, 'E One', '123456789012', 'hdfc0001234', 'HDFC', 'abcde1234f', null)`), "ok");
assert.match(await err("u_e1", `select save_bank_details(${e1}, 'E One', '123456789012', 'HDFC0001234', 'HDFC')`), /locked/, "own re-save locked");
assert.match(await err("u_e1", `select allow_bank_edit(${e1})`), /Not allowed/, "can't unlock own");
assert.match(await err("u_mgr", `select allow_bank_edit(${e1})`), /Not allowed/);
assert.equal(await err("u_e1", `select request_bank_edit()`), "ok");
assert.notEqual(await as("u_hr", `select edit_requested_at from employee_bank where employee_id = ${e1}`), null);
assert.equal(await err("u_hr", `select allow_bank_edit(${e1})`), "ok");
assert.match(await err("u_e1", `select save_bank_details(${e1}, 'E One', '123456789012', 'BAD', 'HDFC')`), /ifsc/);
assert.match(await err("u_e1", `select save_bank_details(${e1}, 'E One', '123456789012', 'HDFC0001234', 'HDFC', 'xx')`), /pan/);
assert.equal(await err("u_e1", `select save_bank_details(${e1}, 'E One', '123456789012', 'hdfc0001234', 'HDFC', 'abcde1234f', null)`), "ok", "unlocked save");
assert.match(await err("u_e1", `select save_bank_details(${e1}, 'E One', '123456789012', 'HDFC0001234', 'HDFC')`), /locked/, "locked again after save");
assert.match(await err("u_e1", `select save_bank_details(${e2}, 'X', '123456789012', 'HDFC0001234', 'HDFC')`), /Not allowed/);
assert.match(await err("u_mgr", `select save_bank_details(${e1}, 'X', '123456789012', 'HDFC0001234', 'HDFC')`), /Not allowed/);
assert.equal(await as("u_hr", "select pan from employee_bank"), "ABCDE1234F", "HR reads, uppercased");
assert.equal(await as("u_mgr", "select count(*) from employee_bank"), "0");
assert.equal(await as("u_e2", "select count(*) from employee_bank"), "0");
// sheet
const line = (emp) => `{"employee_id":"${emp}","basic":25000,"hra":10000,"special":10000,"other_allowance":4000,"gross":49000,"employee_pf":1800,"employer_pf":1800,"pt":200,"lop_days":1}`;
const e1id = await as("u_admin", "select id from employees where email = 'e1@x.com'"), e2id = await as("u_admin", "select id from employees where email = 'e2@x.com'");
assert.match(await err("u_mgr", `select create_payroll_run('2026-10-15', null, '[]')`), /Not allowed/);
assert.match(await err("u_hr", `select create_payroll_run('2026-10-01', null, '[]')`), /Not allowed/, "HR needs an office");
assert.match(await err("u_hr", `select create_payroll_run('2026-10-01', '00000000-0000-0000-0000-00000000000a', '[${line(e2id)}]')`), /out of scope/);
const runId = await as("u_hr", `select create_payroll_run('2026-10-15', '00000000-0000-0000-0000-00000000000a', '[${line(e1id)}]')`);
assert.match(await err("u_admin", `select create_payroll_run('2026-10-01', null, '[]')`), /already exists/);
assert.equal(await as("u_hr", "select other_allowance from payroll_lines"), "4000.00", "Other Allowance persisted separately");
assert.equal(await as("u_hr", `select lop_amount || '/' || net from payroll_lines`), "1580.65/45419.35", "derived in SQL");
assert.equal(await as("u_mgr", "select count(*) from payroll_runs"), "0");
assert.equal(await as("u_e1", "select count(*) from payroll_lines"), "0");
assert.equal(await err("u_hr", `select update_payroll_line((select id from payroll_lines), 0, 500, 100)`), "ok");
assert.equal(await as("u_hr", "select net from payroll_lines"), "46400.00");
assert.match(await err("u_hr", `select review_payroll_run('${runId}', true)`), /Only admin/);
assert.match(await err("u_admin", `select review_payroll_run('${runId}', true)`), /not awaiting/);
assert.equal(await err("u_hr", `select submit_payroll_run('${runId}')`), "ok");
assert.match(await err("u_hr", `select update_payroll_line((select id from payroll_lines), 0, 0, 0)`), /draft/);
assert.match(await err("u_hr", `select review_payroll_run('${runId}', true)`), /Only admin/, "HR can't approve");
assert.match(await err("u_admin", `select review_payroll_run('${runId}', false)`), /note is required/);
assert.equal(await err("u_admin", `select review_payroll_run('${runId}', false, 'fix TDS')`), "ok");
assert.equal(await as("u_hr", `select status || '/' || review_note from payroll_runs`), "draft/fix TDS");
assert.equal(await err("u_hr", `select submit_payroll_run('${runId}')`), "ok");
assert.equal(await err("u_admin", `select review_payroll_run('${runId}', true)`), "ok");
assert.match(await err("u_hr", `select delete_payroll_run('${runId}')`), /draft/, "approved = locked");
assert.equal(await as("u_hr", `delete from payroll_lines returning id`), "ERR", "no direct deletes");
// payslips: own line + run once approved, nobody else's
assert.equal(await as("u_e1", "select l.net || '/' || r.month from payroll_lines l join payroll_runs r on r.id = l.run_id"), "46400.00/2026-10-01", "own approved payslip");
assert.equal(await as("u_e2", "select count(*) from payroll_lines"), "0");
assert.equal(await as("u_e2", "select count(*) from payroll_runs"), "0");

// audit log: triggers record actor + subject, bank values masked, admin-only read
assert.equal(await as("u_admin", "select count(*) > 0 from audit_log where table_name = 'payroll_runs' and action = 'update' and new->>'status' = 'approved' and actor_id = (select id from employees where email = 'a@x.com')"), "true");
assert.equal(await as("u_admin", `select count(*) > 0 from audit_log where table_name = 'employee_salaries' and employee_id = ${e1}`), "true");
assert.equal(await as("u_admin", "select count(*) from audit_log where table_name = 'employee_bank' and (coalesce(new, '{}') || coalesce(old, '{}'))::text ~ '123456789012|ABCDE1234F'"), "0", "no account numbers in the log");
assert.equal(await as("u_hr", "select count(*) from audit_log"), "0", "admins only");
assert.equal(await as("u_admin", "delete from audit_log returning 1"), "ERR", "append-only");

// ── security: exploit attempts must fail ──
{
  await db.exec(`reset role; insert into channels(id, name, type, created_by) select '00000000-0000-0000-0000-0000000000c1', 'secret', 'group', id from employees where email = 'm@x.com';
    insert into channel_members(channel_id, employee_id) select '00000000-0000-0000-0000-0000000000c1', id from employees where email = 'm@x.com';
    insert into messages(channel_id, sender_id, body) select '00000000-0000-0000-0000-0000000000c1', id, 'private' from employees where email = 'm@x.com';`);
  const secret = "00000000-0000-0000-0000-0000000000c1";
  // move own read-marker row into someone else's channel to gain membership
  await as("u_e2", `update channel_members set channel_id = '${secret}' where channel_id = '${dm}' and employee_id = (select id from employees where email = 'e2@x.com') returning channel_id`);
  assert.equal(await as("u_e2", `select count(*) from messages where channel_id = '${secret}'`), "0", "can't hijack membership via read marker");
  // move own message into the Announcements channel / another channel
  assert.equal(await as("u_e1", `update messages set channel_id = '${annId}' where sender_id = (select id from employees where email = 'e1@x.com') returning id`), "ERR", "messages can't be moved/edited");
  // post a fake system announcement via RPC
  assert.equal(await as("u_e1", "select post_announcement('fake')"), "ERR", "post_announcement not callable");
  assert.equal(await as("u_nobody", "select post_announcement('fake')", null), "ERR");
  assert.equal(await as("u_admin", "select * from orphan_uploads(gen_random_uuid())"), "ERR", "orphan_uploads is server-only");
  // fake a department channel for another department
  assert.equal(await as("u_e2", "insert into channels(name, type, department_id, created_by) select 'Eng', 'department', (select id from departments limit 1), id from employees where email = 'e2@x.com' returning id"), "ERR", "only groups via insert");
  // add people to a DM you created
  assert.equal(await as("u_e1", `insert into channel_members(channel_id, employee_id) select '${dm}', id from employees where email = 'm@x.com' returning channel_id`), "ERR", "no extra members in DMs");
  // manager rewrites a leave request beyond the decision
  await db.exec(`reset role; insert into leave_requests(employee_id, leave_type_id, start_date, end_date, days) select e.id, t.id, '2031-03-02', '2031-03-02', 1 from employees e, leave_types t where t.name = 'Casual' and e.email = 'e1@x.com'`);
  assert.equal(await as("u_mgr", "update leave_requests set days = 0.5 where start_date = '2031-03-02' returning days"), "ERR", "reviewers can't edit days");
  assert.equal(await as("u_mgr", "update leave_requests set status = 'approved' where start_date = '2031-03-02' returning status"), "ERR", "reviews only via review_leave()");
  const rid = "(select id from leave_requests where start_date = '2031-03-02')";
  assert.equal(await as("u_admin", `select review_leave(${rid}, true)`), "", "admin can finalize from pending");
  assert.equal(await as("u_e1", "select status from leave_requests where start_date = '2031-03-02'"), "approved");
  // manager moves an attendance row to another day / person
  await db.exec(`reset role; insert into attendance(employee_id, date, mode) select id, '2031-03-03', 'office' from employees where email = 'e1@x.com'`);
  assert.equal(await as("u_mgr", "update attendance set date = '2031-03-04' where date = '2031-03-03' returning date"), "ERR", "only times/mode/note editable");
  assert.notEqual(await as("u_mgr", "update attendance set note = 'fixed' where date = '2031-03-03' returning note"), "ERR");
  // reference someone else's uploaded file
  const e1 = await as("u_e1", "select id from employees where email = 'e1@x.com'");
  const m = await as("u_mgr", "select id from employees where email = 'm@x.com'");
  assert.match(await err("u_e1", `select apply_leave('${typeId}', '2031-04-01', '2031-04-01', false, null, '${m}/x/doc.pdf')`), /Invalid document/);
  assert.equal(await err("u_e1", `select apply_leave('${typeId}', '2031-04-02', '2031-04-02', false, null, '${e1}/x/doc.pdf')`), "ok");
  const lr = await as("u_e1", "select id from leave_requests where start_date = '2031-04-02'");
  assert.match(await err("u_e1", `select update_leave_doc('${lr}', '${m}/x/doc.pdf')`), /Invalid document/);
  assert.match(await err("u_e2", `select update_leave_doc('${lr}', (select id from employees where email = 'e2@x.com') || '/x/doc.pdf')`), /Only your own/);
  assert.equal(await err("u_e1", `select update_leave_doc('${lr}', '${e1}/y/cert.pdf')`), "ok");
  assert.equal(await as("u_e1", `insert into messages(channel_id, sender_id, attachment_path) values ('${dm}', '${e1}', '${m}/x/a.pdf') returning id`), "ERR", "attachments must be your own uploads");
  assert.notEqual(await as("u_e1", `insert into messages(channel_id, sender_id, attachment_path) values ('${dm}', '${e1}', '${e1}/x/a.pdf') returning id`), "ERR");
  // anon (no token) sees nothing
  await db.exec("reset role; set role anon");
  await assert.rejects(db.query("select count(*) from employees"), /permission denied/, "anon has no table access");
  await db.exec("reset role");
}

// rate limiter: 3 per window, then blocked; server key only
{
  const hit = async () => (await db.query("select hit_rate_limit('t', 3, 60) as ok")).rows[0].ok;
  assert.deepEqual([await hit(), await hit(), await hit(), await hit()], [true, true, true, false]);
  assert.equal(await as("u_admin", "select hit_rate_limit('x', 3, 60)"), "ERR", "not callable through the API");
  assert.equal(await as("u_admin", "select count(*) from rate_limits"), "ERR");
  await db.exec("reset role");
  await assert.rejects(db.query("insert into messages(channel_id, body) select id, repeat('x', 5001) from channels limit 1"), /check constraint/, "message length capped");
}

console.log("rls ok");

// office channels: own office only; General: everyone, no calls; employee codes auto-assigned
const chans = "select string_agg(name, ',' order by name) from my_channels() where type in ('office', 'global')";
assert.equal(await as("u_e1", chans), "General,Pune");
assert.equal(await as("u_e2", chans), "General,Mumbai");
assert.equal(await as("u_admin", chans), "General");
const general = "(select id from channels where type = 'global')";
assert.notEqual(await as("u_e2", `insert into messages(channel_id, sender_id, body) values (${general}, (select id from me()), 'hi') returning 1`), "ERR");
assert.equal(await as("u_e1", `select start_call(${general}, 'room')`), "ERR");
await db.exec("reset role");
const mumbai = (await db.query("select id from channels where type = 'office' and name = 'Mumbai'")).rows[0].id;
assert.equal(await as("u_e1", `insert into messages(channel_id, sender_id, body) values ('${mumbai}', (select id from me()), 'x') returning 1`), "ERR");
await db.exec("reset role; insert into employees(email, full_name) values ('n1@x.com', 'N1'), ('n2@x.com', 'N2'); insert into offices(name) values ('Delhi');");
const codes = (await db.query("select employee_code c from employees where employee_code is not null order by employee_code")).rows.map((r) => r.c);
assert.deepEqual(codes, codes.map((_, i) => `OBV${String(i + 1).padStart(3, "0")}`), "gapless OBV001, OBV002…");
assert.equal((await db.query("select count(*)::int n from channels where type = 'office' and name = 'Delhi'")).rows[0].n, 1);

// admin chats: admin creates, picks members, removes, renames, deletes; employees can't
await as("u_admin", "insert into channels(name, type, created_by) values ('Leads', 'group', (select id from me())) returning 1");
await db.exec("reset role");
const leads = (await db.query("select id from channels where name = 'Leads'")).rows[0].id;
assert.notEqual(await as("u_admin", `insert into channel_members(channel_id, employee_id) values ('${leads}', ${e1}), ('${leads}', ${e2}) returning 1`), "ERR");
assert.equal(await as("u_e2", `select name from my_channels() where id = '${leads}'`), "Leads");
assert.equal(await as("u_admin", `select count(*) from channel_members where channel_id = '${leads}'`), "2");
assert.equal(await as("u_e1", `delete from channel_members where channel_id = '${leads}' and employee_id = ${e2} returning 1`), "", "employees can't remove members");
assert.equal(await as("u_admin", `delete from channel_members where channel_id = '${leads}' and employee_id = ${e2} returning 1`), "1");
assert.equal(await as("u_e2", `select name from my_channels() where id = '${leads}'`), "");
assert.equal(await as("u_e1", `update channels set name = 'x' where id = '${leads}' returning 1`), "");
assert.equal(await as("u_admin", `update channels set name = 'Team leads' where id = '${leads}' returning name`), "Team leads");
assert.equal(await as("u_admin", "delete from channels where type = 'global' returning 1"), "", "system channels stay");
assert.equal(await as("u_e1", `delete from channels where id = '${leads}' returning 1`), "");
assert.equal(await as("u_admin", `delete from channels where id = '${leads}' returning 1`), "1");
// admins read every channel, employee DMs included, and see who's in a DM
assert.equal(await as("u_admin", `select count(*) from messages where channel_id = '${dm}' and body = 'hi'`), "1", "admin reads employee DMs");
assert.equal(await as("u_admin", `select count(*) from channel_members where channel_id = '${dm}'`), "2", "admin sees DM members");
assert.equal(await err("u_admin", `insert into messages(channel_id, sender_id, body) select '${dm}', id, 'x' from employees where email = 'a@x.com'`), "ok", "admin posts in any DM");
assert.equal(await as("u_mgr", `select count(*) from messages where channel_id = '${dm}'`), "0", "other employees still can't");
const grpMsg = await as("u_e1", `insert into messages(channel_id, sender_id, body) select '${grp}', id, 'group hi' from employees where email = 'e1@x.com' returning id`);
assert.equal(await as("u_admin", `select body from messages where id = '${grpMsg}'`), "group hi", "admin reads group chats");
assert.equal(await err("u_admin", `insert into messages(channel_id, sender_id, body) select '${grp}', id, 'x' from employees where email = 'a@x.com'`), "ok", "admin posts in any group");
// HR manages group membership but can't read messages
const mgrId = (await db.query("select id from employees where email = 'm@x.com'")).rows[0].id;
assert.equal(await as("u_hr", `select count(*) from channels where id = '${grp}'`), "1", "hr sees group");
assert.equal(await as("u_hr", `select count(*) from messages where channel_id = '${grp}'`), "0", "hr can't read group messages");
assert.equal(await err("u_hr", `insert into channel_members(channel_id, employee_id) values ('${grp}', '${mgrId}')`), "ok", "hr adds member");
assert.match(await err("u_hr", `insert into channel_members(channel_id, employee_id) values ('${grp}', '${adminId}')`), /row-level security/, "not admins");
assert.match(await err("u_e2", `insert into channel_members(channel_id, employee_id) values ('${grp}', '${mgrId}')`), /row-level security|duplicate/, "plain employees can't");
console.log("chat + employee code + admin chat checks passed");

// ── work reports + performance reviews ──
const mumbaiId = "00000000-0000-0000-0000-00000000000b";
await db.exec(`reset role; delete from attendance; delete from holidays;
  update offices set report_daily = true, report_weekly = false, report_monthly = false, work_days = '{1,2,3,4,5}', lat = null where id = '${mumbaiId}';
  insert into attendance(employee_id, date, mode, check_in_at) select id, current_date, 'wfh', now() - interval '1 hour' from employees where email = 'e2@x.com';`);
assert.match(await err("u_e2", "select check_out()"), /daily report is required/, "report blocks check-out when the office needs one");
assert.equal(await as("u_e2", "select count(*) from attendance where check_out_at is not null"), "0", "failed check-out leaves the shift open");
assert.equal(await err("u_e2", "select check_out('Fixed the login bug')"), "ok");
assert.equal(await as("u_e2", "select body from work_reports"), "Fixed the login bug");
assert.equal(await as("u_e1", "select count(*) from work_reports"), "0", "other office: not visible");
assert.equal(await as("u_admin", "select count(*) from work_reports"), "1", "admin reads all reports");
assert.match(await err("u_e2", "insert into work_reports(employee_id, kind, period_start, period_end, body) select id, 'daily', current_date, current_date, 'x' from employees where email = 'e2@x.com'"), /row-level security|permission/, "no direct insert");
// weekly is only due on the office's last working day of the week
await db.exec(`reset role; update offices set report_weekly = true where id = '${mumbaiId}';`);
const dueOn = async (d) => (await db.query(`select reports_due_on((select e from employees e where e.email = 'e2@x.com'), '${d}') as r`)).rows[0].r.join(",");
await db.exec("reset role");
assert.equal(await dueOn("2031-01-08"), "daily", "Wednesday: no weekly yet");
assert.equal(await dueOn("2031-01-10"), "daily,weekly", "Friday: last working day of the week");
await db.exec(`insert into holidays(date, name) values ('2031-01-10', 'x');`);
assert.equal(await dueOn("2031-01-09"), "daily,weekly", "Thursday becomes last day when Friday is a holiday");

// reviews
await db.exec("reset role");
const cycle = async (sub, office) => err(sub, `select start_review_cycle('H1', ${office ? `'${office}'` : "null"}, '2031-01-01', '2031-06-30')`);
assert.match(await cycle("u_e1", "00000000-0000-0000-0000-00000000000a"), /Not allowed/, "employee can't open a cycle");
assert.match(await cycle("u_hr", "00000000-0000-0000-0000-00000000000b"), /Not allowed/, "hr: own office only");
assert.equal(await cycle("u_hr", "00000000-0000-0000-0000-00000000000a"), "ok");
assert.equal(await as("u_e1", "select count(*) from reviews"), "1", "employee sees only their own review");
const rv = await as("u_e1", "select id from reviews");
assert.match(await err("u_mgr", `select submit_manager_review('${rv}', 4, 'Good')`), /self-assessment first/);
assert.match(await err("u_e2", `select submit_self_review('${rv}', 4, 'x')`), /not found/, "can't fill someone else's self review");
assert.equal(await err("u_e1", `select submit_self_review('${rv}', 5, 'Shipped a lot')`), "ok");
assert.match(await err("u_hr", `select submit_manager_review('${rv}', 9, 'x')`), /check|violates/, "rating 1-5");
assert.equal(await err("u_mgr", `select submit_manager_review('${rv}', 4, 'Solid half')`), "ok", "dept manager rates");
assert.match(await err("u_e1", `select submit_self_review('${rv}', 1, 'redo')`), /not found/, "self review locked after manager rating");
assert.equal(await as("u_e1", "select mgr_rating from reviews"), "4");
console.log("work report + review checks passed");

// ── presence ──
await db.exec("reset role; delete from presence");
assert.equal(await err("u_e1", "select presence_ping('tab-aaaa-1111', 'online')"), "ok");
assert.equal(await err("u_e1", "select presence_ping('tab-aaaa-2222', 'idle')"), "ok");
assert.equal(await err("u_e2", "select presence_ping('tab-bbbb-1111', 'idle')"), "ok");
assert.match(await err("u_e2", "select presence_ping('tab-bbbb-2222', 'invisible')"), /check/, "no invisible");
assert.equal(await as("u_mgr", "select string_agg(status, ',' order by status) from presence_list()"), "idle,online", "strongest tab wins; everyone sees everyone");
assert.equal(await as("u_nobody", "select count(*) from presence_list()"), "0", "outsiders see nothing");
assert.equal(await as("u_e1", "select count(*) from presence"), "ERR", "no direct table access");
assert.equal(await as("u_nobody", "select presence_ping('tab-cccc-1111', 'online')"), "", "non-employee ping writes nothing");
await db.exec("reset role");
assert.equal((await db.query("select count(*) from presence where tab = 'tab-cccc-1111'")).rows[0].count, 0);
assert.equal(await err("u_e1", "select presence_leave('tab-aaaa-2222')"), "ok");
await db.exec("reset role; update presence set seen = now() - interval '3 minutes' where tab = 'tab-aaaa-1111'");
assert.equal(await as("u_mgr", "select count(*) from presence_list() l join employees e on e.id = l.employee_id where e.email = 'e1@x.com'"), "0", "stale heartbeat = offline");
// ping can't touch another person's tab
assert.equal(await err("u_e2", "select presence_ping('tab-aaaa-1111', 'dnd')"), "ok");
await db.exec("reset role");
assert.equal((await db.query("select count(*) from presence p join employees e on e.id = p.employee_id where p.tab = 'tab-aaaa-1111' and e.email = 'e1@x.com' and p.status = 'online'")).rows[0].count, 1, "e1's row untouched");
assert.equal(await as("u_e1", "select count(*) filter (where peer_id is null) from my_channels() where type = 'dm'"), "0", "every DM names its other person");
assert.equal(await as("u_e1", "select count(*) from my_channels() where type <> 'dm' and peer_id is not null"), "0");
console.log("presence checks passed");

// ── report edge cases ──
await db.exec(`reset role; delete from holidays; update offices set report_daily = true, report_weekly = true, report_monthly = true, work_days = '{1,2,3,4,5}' where id = '${mumbaiId}';`);
assert.equal(await dueOn("2031-01-31"), "daily,weekly,monthly", "Fri 31 Jan: last working day of week and month");
assert.equal(await dueOn("2031-01-30"), "daily", "Thu 30 Jan: Friday still to come");
assert.equal(await dueOn("2031-02-28"), "daily,weekly,monthly", "month ends on a Friday in Feb 2031");
await db.exec(`reset role; update offices set work_days = '{1,2,3,4,5,6,7}' where id = '${mumbaiId}';`);
assert.equal(await dueOn("2031-01-10"), "daily", "7-day office: Friday is not the last day of the week");
assert.equal(await dueOn("2031-01-12"), "daily,weekly", "Sunday closes the week");
// the RPC the check-out button calls, for someone mid-shift
await db.exec(`reset role; delete from attendance; insert into attendance(employee_id, date, mode, check_in_at) select id, current_date, 'wfh', now() - interval '1 hour' from employees where email = 'e2@x.com';`);
assert.match(await as("u_e2", "select reports_due()::text"), /daily/);
assert.equal(await as("u_e1", "select reports_due()::text"), "{}", "office without the switches on: nothing due");
console.log("report edge cases passed");

// ── entertainment spaces: own side only ──
roles.u_ent2 = "employee";
await db.exec(`reset role; insert into employees(email, full_name, office_id, clerk_user_id, role) values ('ent2@x.com', 'Ent2', '${mumbaiId}', 'u_ent2', 'employee');
  insert into employee_profiles(employee_id, date_of_birth, phone, current_address, emergency_name, emergency_relation, emergency_phone)
    select id, '1995-05-05', '9999999999', 'Mumbai', 'Mom', 'Mother', '8888888888' from employees where email = 'ent2@x.com';
  update employee_profiles set company = 'entertainment' where employee_id in (select id from employees where email in ('e2@x.com', 'ent2@x.com'));`);
const space = (sub, name) => as(sub, `insert into spaces(name, created_by) select '${name}', id from me() returning name`);
const spaceAdd = (sub, email) => as(sub, `insert into space_members(space_id, employee_id) select s.id, e.id from spaces s, employees e where s.name = 'S1' and e.email = '${email}' returning 1`);
const board = async (sub) => {
  await db.exec("reset role");
  const s1 = (await db.query("select id from spaces where name = 'S1'")).rows[0].id; // outsiders can't read it, so pass it in
  return as(sub, `insert into projects(name, created_by, space_id) select 'B1', id, '${s1}' from me() returning name`);
};
assert.equal(await space("u_e1", "X"), "ERR", "logistics staff can't create spaces");
assert.equal(await space("u_e2", "S1"), "S1");
assert.equal(await spaceAdd("u_e2", "e1@x.com"), "ERR", "no logistics people in a space");
assert.equal(await spaceAdd("u_e2", "ent2@x.com"), "1");
assert.equal(await board("u_e1"), "ERR", "outsider can't add a board");
assert.equal(await board("u_ent2"), "B1", "space member adds a board");
assert.equal(await as("u_e2", "select name from projects where space_id is not null"), "B1", "space owner sees the board");
assert.equal(await as("u_e1", "select count(*) from spaces"), "0");
assert.equal(await as("u_mgr", "select count(*) from projects where space_id is not null"), "0", "logistics sees no boards");
assert.equal(await as("u_admin", "select count(*) from spaces"), "1", "admin sees all");
assert.equal(await as("u_e2", "insert into tasks(project_id, title, created_by) select p.id, 'BT', (select id from me()) from projects p where p.name = 'B1' returning title"), "BT");
assert.equal(await assign("u_e2", "ent2@x.com", "BT"), "1", "assign to a space member");
assert.equal(await assign("u_e2", "e1@x.com", "BT"), "ERR", "not to an outsider");
assert.equal(await as("u_e2", "insert into project_members(project_id, employee_id) select p.id, e.id from projects p, employees e where p.name = 'B1' and e.email = 'ent2@x.com' returning 1"), "ERR", "space boards have no project members");
assert.equal(await as("u_ent2", "delete from space_members where employee_id = (select id from me()) returning 1"), "1", "member leaves");
assert.equal(await as("u_ent2", "select count(*) from tasks where title = 'BT'"), "0", "and loses the boards");
assert.equal(await as("u_e2", "select count(*) from task_assignees a join tasks t on t.id = a.task_id where t.title = 'BT'"), "0", "their assignments go with them");
// space columns: seeded, shared by the space's boards, custom ones added / renamed / removed when empty
assert.equal(await as("u_e2", "select string_agg(key, ',' order by position) from space_columns"), "todo,in_progress,review,done");
assert.equal(await as("u_e1", "select count(*) from space_columns"), "0", "outsiders see none");
assert.equal(await as("u_e2", "insert into space_columns(space_id, key, name, position) select id, 'c_shoot', 'Shoot', 4 from spaces where name = 'S1' returning key"), "c_shoot");
assert.equal(await as("u_e2", "insert into space_columns(space_id, key, name, position) select id, 'todo2', 'X', 5 from spaces where name = 'S1' returning key"), "ERR", "custom keys only");
assert.equal(await as("u_e2", "update space_columns set name = 'Backlog' where key = 'todo' returning name"), "Backlog");
assert.equal(await as("u_e2", "update tasks set status = 'c_shoot' where title = 'BT' returning status"), "c_shoot", "move into a custom column");
assert.equal(await as("u_e2", "update tasks set status = 'nope' where title = 'BT' returning status"), "ERR", "not a column of this space");
assert.equal(await as("u_e2", "delete from space_columns where key = 'c_shoot' returning 1"), "", "column with tasks stays");
assert.equal(await as("u_e2", "delete from space_columns where key = 'done' returning 1"), "", "done always exists");
assert.equal(await as("u_e2", "update tasks set status = 'done' where title = 'BT' returning status"), "done");
assert.equal(await as("u_e2", "delete from space_columns where key = 'c_shoot' returning 1"), "1", "empty custom column goes");
// chat across sides
assert.match(await err("u_ent2", "select dm_with((select id from employees where email = 'e1@x.com'))"), /can't message each other/);
assert.equal(await err("u_e2", "select dm_with((select id from employees where email = 'ent2@x.com'))"), "ok");
assert.equal(await as("u_e1", `with g as (insert into channels(name, type, created_by) select 'G', 'group', id from me() returning id)
  insert into channel_members(channel_id, employee_id) select g.id, e.id from g, employees e where e.email = 'e2@x.com' returning 1`), "ERR", "no cross-side group members");
// entertainment hours: own timings and work days when the office switches them on
await db.exec(`reset role; update offices set ent_hours = true, ent_work_start = '14:00', ent_work_end = '23:00', ent_grace_min = 0, ent_work_days = '{6}', work_start = '09:30', dst_enabled = false where id = '${mumbaiId}';
  delete from attendance where date = '2031-06-02';
  insert into attendance(employee_id, date, mode, check_in_at, check_out_at)
    select id, '2031-06-02', 'wfh', ('2031-06-02 13:00'::timestamp at time zone o.tz), ('2031-06-02 23:30'::timestamp at time zone o.tz)
    from employees, (select timezone tz from offices where id = '${mumbaiId}') o where email in ('e2@x.com', 'm@x.com');
  update employees set office_id = '${mumbaiId}' where email = 'm@x.com';`);
assert.equal(await as("u_e2", "select (office_for(id)).work_start_eff from me()"), "14:00:00", "entertainment staff get the entertainment hours");
assert.equal(await as("u_e2", "select (my_office()).work_days::text"), "{6}");
assert.equal(await as("u_admin", "select string_agg(e.email || ':' || r.late, ',' order by e.email) from attendance_report r join employees e on e.id = r.employee_id where r.date = '2031-06-02'"), "e2@x.com:false,m@x.com:true", "13:00 is on time for 14:00 hours, late for 09:30");
assert.equal(await as("u_e2", "select leave_days(id, '2031-06-02', '2031-06-08', false) from me()"), "1", "only their work days count");
await db.exec(`reset role; update employees set office_id = '00000000-0000-0000-0000-00000000000a' where email = 'm@x.com'; update offices set ent_hours = false where id = '${mumbaiId}';`);
assert.equal(await as("u_e2", "select (office_for(id)).work_start_eff from me()"), "09:30:00", "switched off: office hours");
// task extras: watchers, tags, checklist, dates, folders
const bt = "(select id from tasks where title = 'BT')";
await db.exec(`reset role; insert into space_members(space_id, employee_id) select s.id, e.id from spaces s, employees e where s.name = 'S1' and e.email = 'ent2@x.com';`);
assert.equal(await as("u_ent2", `insert into task_watchers(task_id, employee_id) select ${bt}, id from me() returning 1`), "1", "watch a task");
assert.equal(await as("u_e2", "update tasks set status = 'review' where title = 'BT' returning 1"), "1");
assert.equal(await as("u_ent2", "select count(*) from notifications where body like '%moved \"BT\"'"), "1", "watchers hear about moves");
assert.equal(await as("u_e1", `insert into task_watchers(task_id, employee_id) select ${bt}, id from me() returning 1`), "ERR", "outsiders can't watch");
assert.equal(await as("u_e2", `insert into task_tags(task_id, tag) values (${bt}, 'promo') returning tag`), "promo");
assert.equal(await as("u_e2", `insert into task_tags(task_id, tag) values (${bt}, 'Promo') returning tag`), "ERR", "tags are lower case");
assert.equal(await as("u_e1", "select count(*) from task_tags"), "0", "tags: board people only");
assert.equal(await as("u_ent2", `insert into task_checklist(task_id, body) values (${bt}, 'Book studio') returning body`), "Book studio");
assert.equal(await as("u_ent2", "update task_checklist set done = true returning done"), "true");
assert.equal(await as("u_e1", "select count(*) from task_checklist"), "0");
assert.equal(await as("u_e2", "update tasks set start_on = '2031-01-10', due_on = '2031-01-05' where title = 'BT' returning 1"), "ERR", "start before due");
assert.equal(await as("u_e2", "update tasks set start_on = '2031-01-01', due_on = '2031-01-05' where title = 'BT' returning 1"), "1");
assert.match(await as("u_e2", `select string_agg(kind, ',') from task_activity where task_id = ${bt}`), /start/, "start date in the activity");
assert.equal(await as("u_ent2", "insert into space_folders(space_id, name) select id, 'Shoots' from spaces where name = 'S1' returning name"), "Shoots");
assert.equal(await as("u_e1", "insert into space_folders(space_id, name) select id, 'X' from spaces returning name"), "", "outsiders see no space");
assert.equal(await as("u_ent2", "update projects set folder_id = (select id from space_folders where name = 'Shoots') where name = 'B1' returning 1"), "1", "member files a board");
await db.exec(`reset role; insert into projects(id, name, created_by) select '00000000-0000-0000-0000-0000000000f3', 'L', id from employees where email = 'm@x.com';`);
assert.equal(await as("u_admin", "update projects set folder_id = (select id from space_folders where name = 'Shoots') where name = 'L' returning 1"), "ERR", "only space boards go in folders");
await db.exec("reset role; delete from projects where name = 'L';");
assert.equal(await as("u_ent2", "delete from space_folders where name = 'Shoots' returning 1"), "1");
assert.equal(await as("u_e2", "select count(*) from projects where name = 'B1' and folder_id is null"), "1", "folder gone, board stays");
console.log("entertainment checks passed");
