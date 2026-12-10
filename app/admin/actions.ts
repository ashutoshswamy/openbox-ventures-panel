"use server";

import { randomBytes, randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { clerkClient } from "@clerk/nextjs/server";
import { requireAdmin, requireStaff, type Role } from "@/lib/me";
import { completionEmail, mail, missing } from "@/lib/completion";
import { parseProfile } from "@/lib/profile";
import { adminDb, db } from "@/lib/supabase";
import { DEFAULT_TZ, SITE_URL, str, todayIn, zonedIso } from "@/lib/util";

// Writes go through db() (user's token), so RLS double-checks every require*() below.

function done() {
  revalidatePath("/", "layout");
}

function num(fd: FormData, key: string) {
  const v = str(fd, key);
  return v === null ? null : Number(v);
}

const ROLES: Role[] = ["employee", "manager", "branch_head", "hr", "admin"];
// "" = not assigned
function role(fd: FormData): Role | null {
  const r = str(fd, "role") as Role | null;
  if (r && !ROLES.includes(r)) throw new Error("Invalid role");
  return r;
}

// ── Offices ──

export async function saveOffice(fd: FormData) {
  await requireAdmin();
  const row = {
    name: str(fd, "name"),
    address: str(fd, "address"),
    timezone: str(fd, "timezone") ?? DEFAULT_TZ,
    lat: num(fd, "lat"),
    lng: num(fd, "lng"),
    radius_m: num(fd, "radius_m") ?? 200,
    work_start: str(fd, "work_start") ?? "09:30",
    work_end: str(fd, "work_end") ?? "18:30",
    grace_min: num(fd, "grace_min") ?? 15,
    dst_enabled: fd.get("dst_enabled") === "on",
    dst_work_start: str(fd, "dst_work_start") ?? "09:30",
    dst_work_end: str(fd, "dst_work_end") ?? "18:30",
    work_days: fd.getAll("work_days").map(Number),
    ent_hours: fd.get("ent_hours") === "on",
    ent_work_start: str(fd, "ent_work_start") ?? "10:00",
    ent_work_end: str(fd, "ent_work_end") ?? "19:00",
    ent_grace_min: num(fd, "ent_grace_min") ?? 15,
    ent_work_days: fd.getAll("ent_work_days").map(Number),
    report_daily: fd.get("report_daily") === "on",
    report_weekly: fd.get("report_weekly") === "on",
    report_monthly: fd.get("report_monthly") === "on",
  };
  try {
    new Intl.DateTimeFormat("en", { timeZone: row.timezone });
  } catch {
    return `Unknown timezone "${row.timezone}"`;
  }
  const id = str(fd, "id");
  const { error } = id ? await db().from("offices").update(row).eq("id", id) : await db().from("offices").insert(row);
  if (error) return error.message;
  done();
}

export async function deleteOffice(fd: FormData) {
  await requireAdmin();
  const { error } = await db().from("offices").delete().eq("id", str(fd, "id"));
  if (error) return error.message;
  done();
}

// ── Departments ──

export async function saveDepartment(fd: FormData) {
  await requireAdmin();
  const row = { name: str(fd, "name"), office_id: str(fd, "office_id") };
  const id = str(fd, "id");
  const sb = db();
  // department channel is created/renamed by DB triggers
  const { error } = id ? await sb.from("departments").update({ name: row.name }).eq("id", id) : await sb.from("departments").insert(row);
  if (error) return error.message;
  done();
}

export async function deleteDepartment(fd: FormData) {
  await requireAdmin();
  const { error } = await db().from("departments").delete().eq("id", str(fd, "id"));
  if (error) return error.message;
  done();
}

// ── Chats ──
// Admin-made group chats: admin picks the members (admins aren't members themselves).

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function saveChat(fd: FormData) {
  const me = await requireAdmin();
  const name = str(fd, "name");
  if (!name) return "Name required";
  const members = [...new Set(fd.getAll("members").map(String))].filter((m) => UUID.test(m)); // goes into a PostgREST filter string
  if (!members.length) return "Pick at least one member";
  const sb = db();
  let id = str(fd, "id");
  const { data, error } = id
    ? await sb.from("channels").update({ name }).eq("id", id).select("id").single()
    : await sb.from("channels").insert({ name, type: "group", created_by: me.id }).select("id").single();
  if (error) return error.message;
  id = data.id as string;
  const { error: e1 } = await sb.from("channel_members").delete().eq("channel_id", id).not("employee_id", "in", `(${members.join(",")})`);
  if (e1) return e1.message;
  const { error: e2 } = await sb.from("channel_members").upsert(members.map((employee_id) => ({ channel_id: id, employee_id })), { ignoreDuplicates: true });
  if (e2) return e2.message;
  done();
}

export async function deleteChat(fd: FormData) {
  await requireAdmin();
  const { error } = await db().from("channels").delete().eq("id", str(fd, "id"));
  if (error) return error.message;
  done();
}

// ── Employees ──
// Invites carry no role. After they join, an admin assigns one (Clerk publicMetadata.role).

async function invite(email: string) {
  const clerk = await clerkClient();
  const { data: pending } = await clerk.invitations.getInvitationList({ query: email, status: "pending" });
  await Promise.all(pending.map((i) => clerk.invitations.revokeInvitation(i.id)));
  await clerk.invitations.createInvitation({
    emailAddress: email,
    redirectUrl: `${SITE_URL}/sign-up`, // fixed origin, never taken from request headers
    ignoreExisting: true,
  });
}

// department implies office
async function placement(fd: FormData) {
  const department_id = str(fd, "department_id");
  // branch head heads the whole office: no department (field is hidden for them, may still post a value)
  if (!department_id || str(fd, "role") === "branch_head") return { department_id: null, office_id: str(fd, "office_id") };
  const { data } = await db().from("departments").select("office_id").eq("id", department_id).single();
  return { department_id, office_id: data?.office_id ?? null };
}

// employee_code is generated by the DB (OBV001…); alias_name is set by the employee on their profile.

export async function inviteEmployee(fd: FormData) {
  await requireAdmin();
  try {
    const email = str(fd, "email")?.toLowerCase();
    if (!email) return "Email required";
    const ctc = Number(str(fd, "annual_ctc") ?? 0);
    if (str(fd, "annual_ctc") && !(ctc > 0)) return "Enter a valid annual CTC";
    const joined = str(fd, "joined_on");
    const { data: created, error } = await db().from("employees").insert({
      email,
      full_name: str(fd, "full_name"),
      designation: str(fd, "designation"),
      joined_on: joined, // blank → set on first sign-in
      work_mode: str(fd, "work_mode") === "wfh" ? "wfh" : "office",
      ...(await placement(fd)),
    }).select("id").single();
    if (error) return error.code === "23505" ? (error.message.includes("employee_code") ? "Two invites took the same employee code, send it again" : "Employee with this email already exists") : error.message;
    // opening salary revision, effective from the joining date (or today)
    const salaryErr = ctc > 0 ? (await db().rpc("add_salary", { p_emp: created!.id, p_ctc: ctc, p_from: joined ?? todayIn(), p_note: "Joining salary" })).error?.message : null;
    await invite(email);
    if (salaryErr) return `Invited, but salary not saved: ${salaryErr}`;
  } catch (e) {
    return `Saved, but invite failed: ${(e as Error).message}`;
  }
  done();
}

export async function updateEmployee(fd: FormData) {
  const me = await requireAdmin();
  try {
    const id = str(fd, "id")!;
    const sb = db();
    const { data: emp, error } = await sb
      .from("employees")
      .update({ full_name: str(fd, "full_name"), designation: str(fd, "designation"), joined_on: str(fd, "joined_on"), exit_date: str(fd, "exit_date"), reports_to: str(fd, "reports_to"), work_mode: str(fd, "work_mode") === "wfh" ? "wfh" : "office", ...(await placement(fd)) })
      .eq("id", id)
      .select("email, clerk_user_id")
      .single();
    if (error) return error.message;
    const r = role(fd);
    // admins aren't part of the workforce: no office/department (keeps them out of channels, headcounts, manager scope)
    if (r === "admin") await sb.from("employees").update({ office_id: null, department_id: null, designation: null }).eq("id", id);
    if (emp.clerk_user_id && (str(fd, "old_role") ?? null) !== r) {
      if (id === me.id && r !== "admin") return "You can't remove your own admin role";
      await (await clerkClient()).users.updateUserMetadata(emp.clerk_user_id, { publicMetadata: { role: r } }); // null clears it
      await sb.from("employees").update({ role: r }).eq("id", id);
    }
  } catch (e) {
    return (e as Error).message;
  }
  done();
}

// Admin + HR (own office, never admins) change the sign-in email of an account. Reason required, audited.
// DB first (unique check), then Clerk (new verified primary, old one removed); a Clerk failure rolls the DB back.
export async function changeAccountEmail(fd: FormData) {
  const me = await requireStaff();
  if (me.role !== "admin" && me.role !== "hr") return "Not allowed";
  const id = str(fd, "id");
  const email = str(fd, "email")?.toLowerCase();
  const reason = str(fd, "reason");
  if (!id) return "Missing employee";
  if (id === me.id) return "You can't change your own sign-in email";
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return "Enter a valid email";
  if (!reason || reason.length < 5) return "Give a reason for the change (at least 5 characters)";
  if (reason.length > 500) return "Reason is too long";

  const sb = adminDb();
  const { data: emp } = await sb.from("employees").select("email, clerk_user_id, office_id, role").eq("id", id).maybeSingle();
  if (!emp || emp.role === "admin" || (me.role === "hr" && emp.office_id !== me.office_id)) return "Not allowed";
  if (emp.email === email) return "Nothing changed";

  const { error } = await sb.from("employees").update({ email }).eq("id", id);
  if (error) return error.code === "23505" ? "Another employee already uses this email" : error.message;
  try {
    const clerk = await clerkClient();
    if (emp.clerk_user_id) {
      const user = await clerk.users.getUser(emp.clerk_user_id);
      const old = user.primaryEmailAddressId;
      await clerk.emailAddresses.createEmailAddress({ userId: user.id, emailAddress: email, verified: true, primary: true });
      if (old) await clerk.emailAddresses.deleteEmailAddress(old);
    } else {
      // not signed up yet: move the pending invite to the new address
      const { data: pending } = await clerk.invitations.getInvitationList({ query: emp.email, status: "pending" });
      await Promise.all(pending.map((i) => clerk.invitations.revokeInvitation(i.id)));
      await invite(email);
    }
  } catch (e) {
    await sb.from("employees").update({ email: emp.email }).eq("id", id);
    return `Couldn't change the email: ${(e as Error).message}`;
  }
  await sb.from("audit_log").insert({
    actor_id: me.id, employee_id: id, action: "update", table_name: "employees", row_id: id, reason,
    old: { email: emp.email }, new: { email },
  });
  done();
}

// Admin + HR (own office, never admins) set a new password on a signed-up account, optionally emailing the sign-in email + password.
// Blank password + email ticked = generate one. Other sessions are signed out. The password is never stored or logged; the audit row only records that it changed.
export async function resetPassword(fd: FormData) {
  const me = await requireStaff();
  if (me.role !== "admin" && me.role !== "hr") return "Not allowed";
  const id = str(fd, "id");
  if (!id) return "Missing employee";
  if (id === me.id) return "Change your own password from your account menu";
  const typed = str(fd, "password");
  const send = str(fd, "send") === "on";
  if (!typed && !send) return "Type a password, or tick the email box to generate one and send it";
  const password = typed ?? randomBytes(12).toString("base64url"); // generated only when it is emailed, so it is never lost
  if (password.length < 8 || password.length > 72) return "Password must be 8 to 72 characters";

  const sb = adminDb();
  const { data: emp } = await sb.from("employees").select("email, full_name, clerk_user_id, office_id, role, active").eq("id", id).maybeSingle();
  if (!emp || emp.role === "admin" || (me.role === "hr" && emp.office_id !== me.office_id)) return "Not allowed";
  if (!emp.clerk_user_id) return "They haven't signed up yet, so there is no password to set";
  try {
    await (await clerkClient()).users.updateUser(emp.clerk_user_id, { password, signOutOfOtherSessions: true });
  } catch (e) {
    return `Couldn't change the password: ${(e as Error).message}`;
  }
  await sb.from("audit_log").insert({ actor_id: me.id, employee_id: id, action: "update", table_name: "employees", row_id: id, reason: "Password reset", old: null, new: { password: "changed" } });
  done();
  if (!send) return;
  const err = await mail(emp.email, "Your Open Box Ventures sign-in details",
    `Hi ${emp.full_name.split(" ")[0]},\n\nYour password was reset by the admin team. Sign in here: ${SITE_URL}/sign-in\n\nEmail: ${emp.email}\nPassword: ${password}\n\nPlease change it after signing in. Don't share this email.\n\nOpen Box Ventures LLP`);
  if (err) return `Password changed, but the email failed: ${err}. Set the password again and resend.`;
}

// Admin + HR (own office) edit someone's personal details. A reason is required and lands in the audit log.
// Server key on purpose: employee_profiles RLS lets HR see nothing, so scope is checked here.
export async function editPersonalDetails(fd: FormData) {
  const me = await requireStaff();
  if (me.role !== "admin" && me.role !== "hr") return "Not allowed";
  const id = str(fd, "id");
  const reason = str(fd, "reason");
  if (!id) return "Missing employee";
  if (!reason || reason.length < 5) return "Give a reason for the change (at least 5 characters)";
  if (reason.length > 500) return "Reason is too long";
  const parsed = parseProfile(fd);
  if (typeof parsed === "string") return parsed;

  const sb = adminDb();
  const [{ data: emp }, { data: old }] = await Promise.all([
    sb.from("employees").select("office_id, full_name, alias_name, role").eq("id", id).maybeSingle(),
    sb.from("employee_profiles").select("*").eq("employee_id", id).maybeSingle(),
  ]);
  if (!emp || emp.role === "admin" || (me.role === "hr" && emp.office_id !== me.office_id)) return "Not allowed";

  const next = { full_name: parsed.name, alias_name: parsed.alias, ...parsed.profile };
  const prev: Record<string, unknown> = { full_name: emp.full_name, alias_name: emp.alias_name, ...old };
  const changed = Object.keys(next).filter((k) => (prev[k] ?? null) !== next[k as keyof typeof next]);
  if (!changed.length) return "Nothing changed";

  const { error } = await sb.from("employee_profiles").upsert({ employee_id: id, ...parsed.profile, updated_at: new Date().toISOString() });
  if (error) return error.message;
  await sb.from("employees").update({ full_name: parsed.name, alias_name: parsed.alias }).eq("id", id);
  await sb.from("audit_log").insert({
    actor_id: me.id, employee_id: id, action: "update", table_name: "employee_profiles", row_id: id, reason,
    old: Object.fromEntries(changed.map((k) => [k, prev[k] ?? null])),
    new: Object.fromEntries(changed.map((k) => [k, next[k as keyof typeof next]])),
  });
  done();
}

// Admin + HR (own office): ask someone to finish their details / bank account. The link only opens /complete, which needs their own
// sign-in, so it is safe to share. Emailed via Resend (RESEND_API_KEY + MAIL_FROM).
async function mailCompletion(emp: { email: string; full_name: string }, need: { profile: boolean; bank: boolean }) {
  const items = [need.profile && "personal details", need.bank && "bank details"].filter(Boolean).join(" and ");
  const url = `${SITE_URL}/complete`;
  return mail(emp.email, "Complete your details at Open Box Ventures",
    `Hi ${emp.full_name.split(" ")[0]},\n\nPlease sign in and fill in your remaining ${items} here:\n${url}\n\nOpen Box Ventures LLP`, completionEmail(emp.full_name.split(" ")[0], url, SITE_URL, items));
}

export async function sendCompletionLink(id: string): Promise<{ error?: string }> {
  const me = await requireStaff();
  if (me.role !== "admin" && me.role !== "hr") return { error: "Not allowed" };
  const { data: emp } = await adminDb().from("employees").select("email, full_name, office_id, role, active").eq("id", id).maybeSingle();
  if (!emp?.active || emp.role === "admin" || (me.role === "hr" && emp.office_id !== me.office_id)) return { error: "Not allowed" };
  const need = await missing(id);
  if (!need) return { error: "Details and bank account are already filled in" };
  const mailErr = await mailCompletion(emp, need);
  return mailErr ? { error: mailErr } : {};
}

// Admin: everyone in scope. HR: own office only. Emails every active, non-admin employee still missing details or bank account.
export async function sendCompletionLinkAll(): Promise<{ error?: string; sent?: number }> {
  const me = await requireStaff();
  if (me.role !== "admin" && me.role !== "hr") return { error: "Not allowed" };
  let q = adminDb().from("employees").select("id, email, full_name, office_id, role, active, exit_date").eq("active", true).neq("role", "admin");
  if (me.role === "hr") q = q.eq("office_id", me.office_id ?? "");
  const { data: emps } = await q;
  const today = todayIn();
  const candidates = (emps ?? []).filter((e) => !e.exit_date || e.exit_date > today);
  let sent = 0;
  for (const e of candidates) {
    const need = await missing(e.id);
    if (need && !(await mailCompletion(e, need))) sent++;
  }
  return { sent };
}

// ── Document vault ──
// Admin + HR (own office, not themselves) keep files for a person; the person and the same admin/HR read them.
// Uploads go through here (4 MB, Vercel's request cap) and are written with the server key: employee_documents has no client writes.

const DOC_TYPES: Record<string, string> = {
  pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", heic: "image/heic",
  doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};
const DOC_CATEGORIES = ["offer_letter", "contract", "id_proof", "address_proof", "certificate", "tax", "other", "aadhaar", "pan"];

// scope.me set = may manage this person's documents
async function docScope(employeeId: string | null) {
  const me = await requireStaff();
  if (me.role !== "admin" && me.role !== "hr") return { error: "Not allowed" as const };
  const { data: emp } = await adminDb().from("employees").select("office_id").eq("id", employeeId ?? "").maybeSingle();
  if (!emp || (me.role === "hr" && (emp.office_id !== me.office_id || employeeId === me.id))) return { error: "Not allowed" as const };
  return { me };
}

export async function uploadDocument(fd: FormData) {
  const id = str(fd, "employee_id");
  const scope = await docScope(id);
  if (!scope.me) return scope.error;
  const category = str(fd, "category"), file = fd.get("file");
  if (!category || !DOC_CATEGORIES.includes(category)) return "Pick a category";
  const title = str(fd, "title") ?? ({ aadhaar: "Aadhaar card", pan: "PAN card" } as Record<string, string>)[category]; // fixed parts need no title
  if (!title || title.length > 200) return "Give the document a title (up to 200 characters)";
  if (!(file instanceof File) || !file.size) return "Choose a file";
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (!Object.hasOwn(DOC_TYPES, ext)) return "Use a PDF, image or Word file";
  if (file.size > 4 * 1024 * 1024) return "File must be under 4 MB";

  const sb = adminDb();
  const path = `${id}/${randomUUID()}.${ext}`;
  const up = await sb.storage.from("documents").upload(path, file, { contentType: DOC_TYPES[ext] });
  if (up.error) return "Couldn't upload the file. Try again.";
  const { error } = await sb.from("employee_documents").insert({ employee_id: id, category, title, path, expires_on: str(fd, "expires_on"), uploaded_by: scope.me.id });
  if (error) {
    await sb.storage.from("documents").remove([path]);
    return error.message;
  }
  done();
}

export async function deleteDocument(fd: FormData) {
  const sb = adminDb();
  const { data: doc } = await sb.from("employee_documents").select("id, employee_id, path").eq("id", str(fd, "id") ?? "").maybeSingle();
  const scope = await docScope(doc?.employee_id ?? null);
  if (!doc || !scope.me) return scope.error ?? "Not found";
  const { error } = await sb.from("employee_documents").delete().eq("id", doc.id);
  if (error) return error.message;
  await sb.storage.from("documents").remove([doc.path]);
  done();
}

export async function resendInvite(fd: FormData) {
  await requireAdmin();
  try {
    await invite(str(fd, "email")!);
  } catch (e) {
    return (e as Error).message;
  }
  done();
}

// Deactivate = DB inactive (RLS cuts access) + Clerk ban (can't sign in).
export async function setActive(fd: FormData) {
  const me = await requireAdmin();
  const id = str(fd, "id");
  const active = str(fd, "active") === "true";
  if (id === me.id && !active) return "You can't deactivate yourself";
  const { data: emp, error } = await db().from("employees").update({ active }).eq("id", id).select("clerk_user_id").single();
  if (error) return error.message;
  if (emp.clerk_user_id) {
    const clerk = await clerkClient();
    await (active ? clerk.users.unbanUser(emp.clerk_user_id) : clerk.users.banUser(emp.clerk_user_id));
  }
  done();
}

// ── Attendance fixes (manager: own office via RLS) ──

export async function saveAttendance(fd: FormData) {
  await requireStaff();
  const tz = str(fd, "timezone") ?? DEFAULT_TZ;
  const date = str(fd, "date")!;
  const inT = str(fd, "check_in");
  const outT = str(fd, "check_out");
  if (!inT) return "Check-in time required";
  const inAt = zonedIso(date, inT, tz);
  let outAt = outT ? zonedIso(date, outT, tz) : null;
  if (outAt && outAt <= inAt) outAt = new Date(Date.parse(outAt) + 864e5).toISOString(); // overnight shift: out is next day
  const row = {
    mode: str(fd, "mode") ?? "office",
    check_in_at: inAt,
    check_out_at: outAt,
    note: str(fd, "note"),
  };
  const id = str(fd, "id");
  const sb = db();
  const { error } = id
    ? await sb.from("attendance").update(row).eq("id", id)
    : await sb.from("attendance").insert({ ...row, employee_id: str(fd, "employee_id"), date });
  if (error) return error.message;
  done();
}

export async function deleteAttendance(fd: FormData) {
  await requireStaff();
  const { error } = await db().from("attendance").delete().eq("id", str(fd, "id"));
  if (error) return error.message;
  done();
}

// ── Leave ──

export async function reviewLeave(fd: FormData) {
  await requireStaff(); // review_leave() enforces manager → HR/admin order
  const status = str(fd, "status");
  if (status !== "approved" && status !== "rejected") return "Invalid decision";
  const { error } = await db().rpc("review_leave", { p_id: str(fd, "id"), p_approve: status === "approved", p_note: str(fd, "review_note") });
  if (error) return error.message;
  done();
}

export async function reviewRegularization(fd: FormData) {
  await requireStaff(); // review_regularization() limits it to HR (own office) + admin
  const status = str(fd, "status");
  if (status !== "approved" && status !== "rejected") return "Invalid decision";
  const { error } = await db().rpc("review_regularization", { p_id: str(fd, "id"), p_approve: status === "approved", p_note: str(fd, "review_note") });
  if (error) return error.message;
  done();
}

export async function saveLeaveType(fd: FormData) {
  await requireAdmin();
  const row = {
    name: str(fd, "name"),
    paid: fd.get("paid") === "on",
    yearly_quota: num(fd, "yearly_quota") ?? 0,
    accrual: str(fd, "accrual") ?? "yearly",
    carry_forward_max: num(fd, "carry_forward_max") ?? 0,
    allow_half_day: fd.get("allow_half_day") === "on",
    doc_required_after_days: num(fd, "doc_required_after_days"),
    active: fd.get("active") === "on",
  };
  const id = str(fd, "id");
  const { error } = id ? await db().from("leave_types").update(row).eq("id", id) : await db().from("leave_types").insert(row);
  if (error) return error.message;
  done();
}

export async function saveHoliday(fd: FormData) {
  await requireAdmin();
  const { error } = await db().from("holidays").insert({ date: str(fd, "date"), name: str(fd, "name"), office_id: str(fd, "office_id") });
  if (error) return error.message;
  done();
}

export async function deleteHoliday(fd: FormData) {
  await requireAdmin();
  const { error } = await db().from("holidays").delete().eq("id", str(fd, "id"));
  if (error) return error.message;
  done();
}

// ── Announcements (posts into the company Announcements chat channel; admins + managers, RLS enforces) ──

export async function saveAnnouncement(fd: FormData) {
  const me = await requireStaff();
  const title = str(fd, "title");
  const body = str(fd, "body");
  if (!title || !body) return "Add a headline and a message";
  const sb = db();
  const { data: ch } = await sb.from("channels").select("id").eq("announcements", true).single();
  if (!ch) return "Announcements channel missing. Re-run supabase/schema.sql (after reset.sql).";
  const { error } = await sb.from("messages").insert({ channel_id: ch.id, sender_id: me.id, body: `${title}\n\n${body}`, attachment_path: str(fd, "attachment") });
  if (error) return error.message;
  done();
}

export async function deleteAnnouncement(fd: FormData) {
  await requireStaff();
  // RLS: managers only match their own posts
  const { data, error } = await db().from("messages").delete().eq("id", str(fd, "id")).select("id");
  if (error) return error.message;
  if (!data?.length) return "You can only delete your own posts";
  done();
}

// ── Issues ──

export async function setIssueStatus(fd: FormData) {
  const me = await requireAdmin();
  const resolved = str(fd, "status") === "resolved";
  const { error } = await db()
    .from("issues")
    .update({
      status: resolved ? "resolved" : "open",
      admin_note: str(fd, "admin_note"),
      resolved_by: resolved ? me.id : null,
      resolved_at: resolved ? new Date().toISOString() : null,
    })
    .eq("id", str(fd, "id"));
  if (error) return error.message;
  done();
}

// Posts today's birthday / anniversary / holiday-eve announcements that are still missing (same job as the daily cron; safe to repeat).
export async function syncReminders() {
  await requireStaff();
  const { error } = await adminDb().rpc("daily_reminders");
  if (error) return error.message;
  revalidatePath("/", "layout");
}

// ── Jobs (admin + HR; public applications live in app/careers/actions.ts) ──

async function requireHiring() {
  const me = await requireStaff();
  if (me.role !== "admin" && me.role !== "hr") throw new Error("Forbidden");
  return me;
}

export async function saveJob(fd: FormData) {
  const me = await requireHiring();
  const title = str(fd, "title");
  const description = str(fd, "description");
  if (!title || !description) return "Title and description are required";
  const { error } = await db().from("jobs").insert({
    title, description, department: str(fd, "department"), location: str(fd, "location"), type: str(fd, "type") ?? "full_time", created_by: me.id,
  });
  if (error) return error.message;
  done();
}

export async function setJobOpen(fd: FormData) {
  await requireHiring();
  const { error } = await db().from("jobs").update({ open: str(fd, "open") === "true" }).eq("id", str(fd, "id"));
  if (error) return error.message;
  done();
}

export async function deleteJob(fd: FormData) {
  await requireHiring();
  const id = str(fd, "id");
  const sb = db();
  const { data: apps } = await sb.from("job_applications").select("resume_path").eq("job_id", id);
  const { error } = await sb.from("jobs").delete().eq("id", id);
  if (error) return error.message;
  if (apps?.length) await adminDb().storage.from("resumes").remove(apps.map((a) => a.resume_path));
  done();
}

export async function setApplicationStatus(fd: FormData) {
  await requireHiring();
  const status = str(fd, "status");
  if (!status || !["new", "shortlisted", "rejected", "hired"].includes(status)) return "Invalid status";
  const { error } = await db().from("job_applications").update({ status }).eq("id", str(fd, "id"));
  if (error) return error.message;
  done();
}
