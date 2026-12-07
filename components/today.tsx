import { Building2, House, TriangleAlert } from "lucide-react";
import { db } from "@/lib/supabase";
import { DEFAULT_TZ, todayIn } from "@/lib/util";
import { getMe } from "@/lib/me";
import { shiftDay } from "@/lib/calendar";
import { CheckIn, type ReportKind } from "./check-in";
import { Workday } from "./workday";

// Today's attendance: live workday clock + check-in/out.
export async function Today({ officeId, workMode = "wfh" }: { officeId: string | null; workMode?: "office" | "wfh" }) {
  const sb = db();
  const [{ data: shift }, { data: office }] = await Promise.all([
    sb.rpc("my_shift"),
    officeId ? sb.from("offices").select("name, timezone, work_start_eff, work_end_eff, grace_min").eq("id", officeId).maybeSingle() : { data: null },
  ]);
  // shift spans midnight (e.g. 17:30-02:30), so look it up by check-in time, not calendar date
  const { data: a } = shift?.id ? await sb.from("attendance_report").select("*").eq("id", shift.id).maybeSingle() : { data: null };
  const status = !a ? "none" : a.check_out_at ? "out" : "in";
  const due: ReportKind[] = status === "in" ? ((await sb.rpc("reports_due")).data ?? []) : [];
  const tz = office?.timezone ?? DEFAULT_TZ;
  const prefill = due.length && a ? await finishedTasks(due, a.check_in_at, tz) : {};
  const day = new Date().toLocaleDateString("en-IN", { timeZone: tz, weekday: "long", day: "numeric", month: "long" });

  return (
    <section className="card relative overflow-hidden p-6 md:p-7">
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <span className="eyebrow">{day}</span>
        {office && <span className="badge"><Building2 /> {office.name}</span>}
        {a && (
          <span className={`badge ${a.mode === "wfh" ? "badge-blue" : "badge-green"}`}>
            {a.mode === "wfh" ? <House /> : <Building2 />} {a.mode === "wfh" ? "Working from home" : "In office"}
          </span>
        )}
        {a?.late && <span className="badge badge-amber"><TriangleAlert /> Late</span>}
        {a?.hours != null && <span className="badge badge-teal">{a.hours} h worked</span>}
      </div>
      <div className="grid gap-8 lg:grid-cols-[1fr_auto] lg:items-end">
        <Workday
          tz={tz}
          start={office?.work_start_eff ?? "09:30"}
          end={office?.work_end_eff ?? "18:30"}
          grace={office?.grace_min ?? 15}
          checkIn={a?.check_in_at}
          checkOut={a?.check_out_at}
        />
        <CheckIn status={status} due={due} canWfh={workMode === "wfh"} prefill={prefill} />
      </div>
    </section>
  );
}

// Work report draft: tasks I moved to Done in each report's period (daily: this shift; weekly: last 7 days; monthly: this month).
// ponytail: approximate periods, the person edits the text before checking out anyway
async function finishedTasks(due: ReportKind[], checkIn: string, tz: string) {
  const me = await getMe();
  const day = todayIn(tz);
  const since: Record<ReportKind, string> = { daily: checkIn, weekly: shiftDay(day, -6), monthly: day.slice(0, 8) + "01" };
  const from = due.map((k) => since[k]).sort()[0];
  const { data } = await db().from("task_activity").select("created_at, task_id, task:tasks(title, project:projects(name))")
    .eq("actor_id", me?.id ?? "").eq("kind", "status").eq("to_value", "done").gte("created_at", from).order("created_at");
  const rows = (data ?? []) as unknown as { created_at: string; task_id: string; task: { title: string; project: { name: string } | null } | null }[];
  const out: Partial<Record<ReportKind, string>> = {};
  for (const k of due) {
    const seen = new Map<string, string>();
    for (const r of rows) if (r.task && r.created_at >= since[k]) seen.set(r.task_id, `- ${r.task.title}${r.task.project ? ` (${r.task.project.name})` : ""}`);
    if (seen.size) out[k] = `Completed tasks:\n${[...seen.values()].join("\n")}\n`;
  }
  return out;
}
