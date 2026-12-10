import "server-only";
import type { Assigned } from "./me";
import { db } from "./supabase";
import { pendingCounts } from "./pending";
import type { NavLink } from "@/components/nav";

// Shell props per panel. Shared by the panel layouts and /chat (which admins and the workforce both use).

export function employeeNav(me: Assigned) {
  if (me.ent) return { panel: "Entertainment", links: entLinks, switchTo: undefined };
  const links: NavLink[] = [
    ["/", "Dashboard", "dashboard"],
    ["/projects", "Projects", "projects"],
    ["/attendance", "Attendance", "attendance"],
    ["/leave", "Leave", "leave"],
    ["/chat", "Chat", "chat"],
    ["/directory", "Directory", "directory"],
    ["/time-zones", "Time zones", "timezones"],
    ["/reviews", "Reviews", "reviews"],
    ["/payslips", "Payslips", "payroll"],
    ["/documents", "Documents", "documents"],
    ["/profile", "My details", "profile"],
    ["/support", "Report an issue", "support"],
  ];
  const switchTo = me.role === "manager" || me.role === "branch_head" || me.role === "hr" ? me.role === "hr" ? { href: "/hr", label: "HR portal" } : { href: "/admin", label: "Manager panel" } : undefined;
  return { panel: "Workspace", links, switchTo };
}

// Entertainment staff: no logistics pages (directory, reviews, time zones); boards live in spaces
const entLinks: NavLink[] = [
  ["/", "Dashboard", "dashboard"],
  ["/projects", "Spaces", "projects"],
  ["/attendance", "Attendance", "attendance"],
  ["/leave", "Leave", "leave"],
  ["/chat", "Chat", "chat"],
  ["/payslips", "Payslips", "payroll"],
  ["/documents", "Documents", "documents"],
  ["/profile", "My details", "profile"],
  ["/support", "Report an issue", "support"],
];

export async function adminNav(me: Assigned) {
  const admin = me.role === "admin";
  const sb = db();
  const [pending, { count: issues }] = await Promise.all([
    pendingCounts(sb, me.id),
    admin ? sb.from("issues").select("id", { count: "exact", head: true }).eq("status", "open") : { count: 0 },
  ]);
  const links: NavLink[] = [
    ["/admin", "Overview", "overview"],
    ["/projects", "Projects", "projects"],
    ["/admin/employees", "Employees", "employees"],
    ...(admin ? ([["/admin/offices", "Offices", "offices"], ["/admin/departments", "Departments", "departments"]] as NavLink[]) : []),
    ["/admin/attendance", "Attendance", "attendance", pending.regularizations],
    ["/admin/leave", "Leave", "approvals", pending.leave],
    ["/admin/reports", "Work reports", "reports"],
    ["/admin/reviews", "Reviews", "reviews"],
    ["/admin/announcements", "Announcements", "announcements"],
    ["/admin/time-zones", "Time zones", "timezones"],
  ];
  if (admin) {
    links.push(["/chat", "Chat", "chat"]);
    links.push(["/admin/chats", "Group chats", "chat"]);
    links.push(["/admin/payroll", "Payroll", "payroll"]);
    links.push(["/admin/jobs", "Jobs", "jobs"]);
    links.push(["/admin/issues", "Issues", "issues", issues ?? 0]);
    links.push(["/admin/audit", "Audit log", "audit"]);
  }
  const switchTo = admin ? undefined : { href: "/", label: "My workspace" };
  return { panel: admin ? "Admin" : me.role === "branch_head" ? "Branch head" : "Manager", links, switchTo };
}
