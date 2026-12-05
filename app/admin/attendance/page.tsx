import { staffPage } from "@/lib/me";
import { db } from "@/lib/supabase";
import { DEFAULT_TZ, fmtDate, fmtTime, todayIn } from "@/lib/util";
import { calView, daysWithin, eachDay, isoDow, onShift, pageOf, shiftDay, validDay } from "@/lib/calendar";
import Link from "next/link";
import { Building2, CalendarDays, ChartColumn, Check, ChevronDown, ClockAlert, Download, House, Palmtree, Pencil, Plus, Save, Trash2, Table2, TriangleAlert, UserX, X } from "lucide-react";
import { ActionForm } from "@/components/action-form";
import { Avatar } from "@/components/avatar";
import { AutoForm } from "@/components/auto-form";
import { Calendar, type CalCell } from "@/components/calendar";
import { PersonSelect } from "@/components/person-select";
import { ExportForm } from "@/components/export-form";
import { Pager } from "@/components/pager";
import { PageHeader } from "@/components/shell";
import { deleteAttendance, reviewRegularization, saveAttendance } from "../actions";

export const metadata = { title: "Attendance" };

const hhmm = (iso: string | null, tz: string) =>
  iso ? new Date(iso).toLocaleTimeString("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" }) : "";

const SIZE = 25;

export default async function AdminAttendance({ searchParams }: PageProps<"/admin/attendance">) {
  const me = await staffPage();
  const sp = await searchParams;
  const today = todayIn();
  const date = validDay(sp.date, today);
  const { view, at, from, to } = calView(sp, date);
  const { page, from: r0, to: r1 } = pageOf(sp.page, SIZE);
  const office = me.role === "admin" ? (sp.office ? String(sp.office) : null) : me.office_id;
  const emp = sp.emp ? String(sp.emp) : null; // calendar filter: one person
  const sb = db();

  let emps = sb.from("employees").select("id, full_name, office_id, avatar_url, joined_on, exit_date").eq("active", true).not("clerk_user_id", "is", null).or("role.is.null,role.neq.admin").order("full_name");
  if (office) emps = emps.eq("office_id", office);
  // calendar: head count per day. PostgREST caps a request at 1000 rows, so page through the range.
  const monthRows = async () => {
    const all: { date: string; late: boolean; employee_id: string; full_name: string; check_in_at: string; check_out_at: string | null; office_id: string | null }[] = [];
    for (let i = 0; ; i += 1000) {
      let mq = sb.from("attendance_report").select("date, late, employee_id, full_name, check_in_at, check_out_at, office_id").gte("date", from).lte("date", to < today ? to : today).order("id").range(i, i + 999);
      if (office) mq = mq.eq("office_id", office);
      if (emp) mq = mq.eq("employee_id", emp);
      const { data } = await mq;
      all.push(...(data ?? []));
      if ((data?.length ?? 0) < 1000) return all;
    }
  };
  // regularization filters (own params, so the calendar filters stay separate); inner join so the limit applies after filtering
  const EMP = "employee:employees!regularizations_employee_id_fkey!inner(full_name, avatar_url, office_id, department_id)";
  const roffice = me.role === "admin" && sp.roffice ? String(sp.roffice) : null;
  const rdept = sp.rdept ? String(sp.rdept) : null;
  const { data: depts } = await sb.from("departments").select("id, name, office_id").order("name");
  const deptIds = (depts ?? []).filter((d) => d.name === rdept).map((d) => d.id);
  const regQ = () => {
    let q = sb.from("regularizations").select(`*, ${EMP}`);
    if (roffice) q = q.eq("employee.office_id", roffice);
    if (rdept) q = q.in("employee.department_id", deptIds);
    return q;
  };
  const [{ data: people }, { data: offices }, { data: rows }, { data: leaves }, { data: regs, error: regsError }, { data: regDone }, monthAtt, { data: monthLeaves }] = await Promise.all([
    emps,
    sb.from("offices").select("id, name, timezone").order("name"),
    sb.from("attendance_report").select("*").in("date", date === today ? [date, shiftDay(date, -1)] : [date]),
    sb.from("leave_requests").select("employee_id, type:leave_types(name)").eq("status", "approved").lte("start_date", date).gte("end_date", date),
    regQ().eq("status", "pending").neq("employee_id", me.id).order("date"),
    regQ().neq("status", "pending").order("reviewed_at", { ascending: false }).limit(25),
    monthRows(),
    sb.from("leave_requests").select("employee_id, start_date, end_date, employee:employees!leave_requests_employee_id_fkey(office_id)").eq("status", "approved").lte("start_date", to).gte("end_date", from),
  ]);

  const tzOf = (officeId: string | null) => offices?.find((o) => o.id === officeId)?.timezone ?? DEFAULT_TZ;
  const cells: Record<string, CalCell> = {};
  const staff = (people ?? []).filter((p) => !emp || p.id === emp);
  const nameOf = (id: string) => people?.find((p) => p.id === id)?.full_name ?? "?";
  for (const d of eachDay(from, to)) {
    const day = monthAtt.filter((r) => r.date === d);
    const late = day.filter((r) => r.late);
    const away = (monthLeaves ?? []).filter((l) => (!emp || l.employee_id === emp) && (!office || (l.employee as { office_id?: string } | null)?.office_id === office) && daysWithin(l.start_date, l.end_date, from, to).includes(d));
    const awayIds = new Set(away.map((l) => l.employee_id));
    const inIds = new Set(day.map((r) => r.employee_id));
    // absent = working-day staff (employed that day) with no check-in and no approved leave; weekends/holidays not excluded beyond Sat/Sun
    const out = d < today && isoDow(d) <= 5 ? staff.filter((p) => !inIds.has(p.id) && !awayIds.has(p.id) && (!p.joined_on || d >= p.joined_on) && (!p.exit_date || d <= p.exit_date)) : [];
    const dayOf = (iso: string, tz: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: tz });
    const times = (rs: typeof day) => rs.map((r) => {
      const tz = tzOf(r.office_id);
      const next = r.check_out_at && dayOf(r.check_out_at, tz) !== dayOf(r.check_in_at, tz) ? ` (${new Date(r.check_out_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: tz })})` : ""; // overnight shift: show the check-out date
      return { name: r.full_name, in: fmtTime(r.check_in_at, tz), out: fmtTime(r.check_out_at, tz) + next };
    }).sort((a, b) => a.name.localeCompare(b.name));
    const names = (rs: { full_name: string }[]) => rs.map((r) => ({ name: r.full_name })).sort((a, b) => a.name.localeCompare(b.name));
    const q = new URLSearchParams({ ...(office ? { office } : {}), ...(emp ? { emp } : {}), date: d, view, at });
    cells[d] = {
      href: `?${q}`,
      off: isoDow(d) > 5,
      lines: [
        ...(day.length ? [{ text: `${day.length} present`, tone: "green" as const, people: times(day) }] : []),
        ...(late.length ? [{ text: `${late.length} late`, tone: "amber" as const, people: times(late) }] : []),
        ...(away.length ? [{ text: `${away.length} on leave`, tone: "muted" as const, people: names(away.map((l) => ({ full_name: nameOf(l.employee_id) }))) }] : []),
        ...(out.length ? [{ text: `${out.length} absent`, tone: "red" as const, people: names(out) }] : []),
      ],
    };
  }
  const canReview = me.role === "hr" || me.role === "admin"; // review_regularization() enforces this too
  const recOf = (id: string) => rows?.find((r) => r.employee_id === id && onShift(r, date));
  const leaveOf = (id: string) => leaves?.find((l) => l.employee_id === id);

  const present = people?.filter((p) => recOf(p.id)).length ?? 0;
  const onLeave = people?.filter((p) => !recOf(p.id) && leaveOf(p.id)).length ?? 0;

  return (
    <>
    <PageHeader title="Attendance" sub={`${present} present · ${onLeave} on leave · ${(people?.length ?? 0) - present - onLeave} absent`}>
      <Link href={`${me.role === "hr" ? "/hr" : "/admin"}/attendance/monthly`} className="btn"><Table2 /> Monthly view</Link>
      <Link href={`${me.role === "hr" ? "/hr" : "/admin"}/attendance/analytics`} className="btn"><ChartColumn /> Analytics</Link>
    </PageHeader>
    <div className="space-y-6">
      <AutoForm className="flex flex-wrap items-center gap-2">
        <input type="date" name="date" defaultValue={date} className="input w-auto" />
        <PersonSelect name="emp" defaultValue={emp} empty="All employees" ariaLabel="Employee" submitOnPick className="input w-56" options={(people ?? []).map((p) => ({ id: p.id, label: p.full_name }))} />
        {me.role === "admin" && (
          <select name="office" defaultValue={office ?? ""} className="input w-auto">
            <option value="">All offices</option>
            {offices?.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        )}
      </AutoForm>

      {regsError && <p className="text-sm text-red" role="alert">Couldn&apos;t load regularization requests: {regsError.message}</p>}

      {(!!regs?.length || !!regDone?.length || roffice || rdept) && (
      <details open={!!(roffice || rdept)} className="card group">
        <summary className="h2 mb-0 flex cursor-pointer list-none items-center gap-2"><ClockAlert /> Regularizations{!!regs?.length && <span className="badge badge-amber">{regs.length} pending</span>}<ChevronDown className="ml-auto size-4 text-muted transition-transform group-open:rotate-180" /></summary>
        <div className="mt-4 space-y-6">
          <AutoForm className="flex flex-wrap items-center gap-2">
            {Object.entries({ date, view, at, ...(emp ? { emp } : {}), ...(office ? { office } : {}) }).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
            {me.role === "admin" && (
              <select name="roffice" defaultValue={roffice ?? ""} className="input w-auto" aria-label="Regularization office">
                <option value="">All offices</option>
                {offices?.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
            )}
            <select name="rdept" defaultValue={rdept ?? ""} className="input w-auto" aria-label="Regularization department">
              <option value="">All departments</option>
              {[...new Set((depts ?? []).filter((d) => !roffice || d.office_id === roffice).map((d) => d.name))].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </AutoForm>
          {!regs?.length && !regDone?.length && <p className="text-sm text-muted">No regularizations match.</p>}
      {!!regs?.length && (
        <section>
          <h3 className="mb-2 font-medium">Requests</h3>
          <ul className="divide-y divide-line">
            {regs.map((r) => {
              const tz = tzOf(r.employee?.office_id ?? null);
              return (
                <li key={r.id} className="flex flex-wrap items-center gap-3 py-3">
                  <Avatar name={r.employee?.full_name ?? "?"} src={r.employee?.avatar_url} size="size-8 text-xs" />
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">{r.employee?.full_name}</div>
                    <div className="text-sm text-muted tabular-nums">
                      {fmtDate(r.date)} · {r.mode === "wfh" ? "Home" : "Office"} · {fmtTime(r.check_in_at, tz)} - {fmtTime(r.check_out_at, tz)}
                    </div>
                    <div className="text-sm">{r.reason}</div>
                  </div>
                  {canReview ? (
                    <ActionForm action={reviewRegularization} className="flex flex-wrap gap-2">
                      <input type="hidden" name="id" value={r.id} />
                      <input name="review_note" placeholder="Note (optional)" aria-label="Note (optional)" className="input w-auto min-w-40" />
                      <button name="status" value="rejected" className="btn btn-danger"><X /> Reject</button>
                      <button name="status" value="approved" className="btn btn-primary"><Check /> Approve</button>
                    </ActionForm>
                  ) : (
                    <span className="badge badge-amber">Waiting for HR</span>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {!!regDone?.length && (
        <section className="overflow-x-auto">
          <h3 className="mb-2 font-medium">Reviewed</h3>
          <table className="table">
            <thead><tr><th>Employee</th><th>Date</th><th>In - Out</th><th>Reason</th><th>Status</th><th>Note</th></tr></thead>
            <tbody>
              {regDone.map((r) => {
                const tz = tzOf(r.employee?.office_id ?? null);
                return (
                  <tr key={r.id}>
                    <td>{r.employee?.full_name}</td>
                    <td>{fmtDate(r.date)}</td>
                    <td className="tabular-nums">{fmtTime(r.check_in_at, tz)} - {fmtTime(r.check_out_at, tz)}</td>
                    <td>{r.reason}</td>
                    <td><span className={`badge ${r.status === "approved" ? "badge-green" : "badge-red"}`}>{r.status}</span></td>
                    <td>{r.review_note}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}
        </div>
      </details>
      )}

      <section className="card">
        <h2 className="h2"><CalendarDays /> Calendar</h2>
        <Calendar view={view} at={at} cells={cells} today={today} selected={date} params={{ ...(office ? { office } : {}), ...(emp ? { emp } : {}), date }} legend={[["green", "Present"], ["amber", "Late"], ["red", "Absent"], ["muted", "On leave"]]} />
        <p className="mt-2 text-xs text-muted">Click a number to list the day below, or a chip to see who.</p>
      </section>

      {!emp && ( // one person picked in the calendar filter: no day list
      <section className="card overflow-x-auto">
        <h2 className="h2">{fmtDate(date)}</h2>
        <table className="table">
          <thead><tr><th>Employee</th><th>Status</th><th>In</th><th>Out</th><th>Hours</th><th></th></tr></thead>
          <tbody>
            {people?.slice(r0, r1 + 1).map((p) => {
              const r = recOf(p.id);
              const l = leaveOf(p.id);
              const tz = tzOf(p.office_id);
              return (
                <tr key={p.id} className="[&>td]:align-top">
                  <td><span className="flex items-center gap-2.5 font-medium"><Avatar name={p.full_name} src={p.avatar_url} size="size-8 text-xs" userId={p.id} /> {p.full_name}</span></td>
                  <td>
                    <span className="flex flex-wrap gap-1">
                      {r ? (r.mode === "wfh" ? <span className="badge badge-blue"><House /> Home</span> : <span className="badge badge-green"><Building2 /> Office</span>)
                        : l ? <span className="badge badge-amber"><Palmtree /> {(l.type as { name?: string } | null)?.name ?? "Leave"}</span>
                        : <span className="badge badge-red"><UserX /> Absent</span>}
                      {r?.late && <span className="badge badge-amber"><TriangleAlert /> Late</span>}
                      {r?.early_leave && <span className="badge">Left early</span>}
                    </span>
                  </td>
                  <td className="tabular-nums">{fmtTime(r?.check_in_at, tz)}</td>
                  <td className="tabular-nums">{fmtTime(r?.check_out_at, tz)}</td>
                  <td className="tabular-nums">{r?.hours ?? "-"}</td>
                  <td className="text-right">
                    {p.id !== me.id && (
                      <details className="group inline-flex flex-col items-end text-left">
                        <summary className="btn btn-ghost btn-icon cursor-pointer" title={r ? "Edit entry" : "Add entry"}>{r ? <Pencil /> : <Plus />}</summary>
                        <div className="mt-2 w-[26rem] max-w-[80vw] space-y-3 rounded-xl border border-line bg-surface-2/50 p-4">
                          <ActionForm action={saveAttendance} keep className="flex flex-wrap gap-2">
                            {r ? <input type="hidden" name="id" value={r.id} /> : <input type="hidden" name="employee_id" value={p.id} />}
                            <input type="hidden" name="date" value={date} />
                            <input type="hidden" name="timezone" value={tz} />
                            <select name="mode" defaultValue={r?.mode ?? "office"} className="input w-auto">
                              <option value="office">Office</option><option value="wfh">WFH</option>
                            </select>
                            <input type="time" name="check_in" required defaultValue={hhmm(r?.check_in_at, tz)} className="input w-auto" />
                            <input type="time" name="check_out" defaultValue={hhmm(r?.check_out_at, tz)} className="input w-auto" />
                            <input name="note" placeholder="Note" aria-label="Note" defaultValue={r?.note ?? ""} className="input w-auto flex-1" />
                            <button className="btn btn-primary"><Save /> Save</button>
                          </ActionForm>
                          {r && (
                            <ActionForm action={deleteAttendance} confirm="Delete this attendance entry?">
                              <input type="hidden" name="id" value={r.id} />
                              <button className="btn btn-ghost btn-danger"><Trash2 /> Delete entry</button>
                            </ActionForm>
                          )}
                        </div>
                      </details>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <Pager page={page} total={people?.length ?? 0} size={SIZE} />
      </section>
      )}

      <section className="card">
        <h2 className="h2"><Download /> Export attendance muster</h2>
        <ExportForm action="/admin/attendance/export" date={date} office={office} people={people ?? []} />
      </section>
    </div>
    </>
  );
}
