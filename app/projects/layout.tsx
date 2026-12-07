import { pageMe } from "@/lib/me";
import { adminNav, employeeNav } from "@/lib/nav";
import { Shell } from "@/components/shell";

// Outside the panel groups (like /chat): admins get their panel's shell, everyone else the workspace.
export default async function ProjectsLayout({ children }: LayoutProps<"/projects">) {
  const me = await pageMe();
  const nav = me.role === "admin" ? await adminNav(me) : employeeNav(me);
  return <Shell {...nav} user={{ id: me.id, name: me.full_name, role: me.role, avatar: me.avatar_url }}>{children}</Shell>;
}
