import { SignOutButton } from "@clerk/nextjs";
import { LogOut, ShieldOff } from "lucide-react";
import { Logo as Mark } from "./logo";
import { Nav, type NavLink } from "./nav";
import { ThemeToggle } from "./theme-toggle";
import { UserMenu, type PanelSwitch } from "./user-menu";
import { AvatarSync } from "./avatar-sync";
import { LiveRefresh } from "./live-refresh";
import { GlobalSearch } from "./search";
import { Pwa } from "./pwa";
import { StatusPicker } from "./status-dot";
import { SidebarToggle } from "./sidebar-toggle";
import { ShortcutsButton } from "./keyboard-hints";
import { Notifications } from "./notifications";
import { HelpBot } from "./help-bot";
import { cookies } from "next/headers";

function Logo({ panel }: { panel: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <Mark size={36} />
      <div className="min-w-0 leading-tight group-data-[collapsed=true]/shell:lg:hidden">
        <div className="truncate text-[15px] font-semibold tracking-tight lg:whitespace-normal">Open Box Ventures LLP</div>
        <div className="text-xs text-muted">{panel}</div>
      </div>
    </div>
  );
}

export async function Shell({
  panel,
  links,
  user,
  switchTo,
  children,
}: {
  panel: string;
  links: NavLink[];
  switchTo?: PanelSwitch;
  user: { id: string; name: string; role: string; avatar: string | null };
  children: React.ReactNode;
}) {
  const collapsed = (await cookies()).get("sidebar")?.value === "1";
  return (
    <div data-shell data-collapsed={collapsed ? "true" : "false"} className="group/shell flex min-h-dvh w-full min-w-0 flex-1 flex-col lg:flex-row">
      <a href="#main" className="skip">Skip to content</a>
      <AvatarSync stored={user.avatar} />
      <LiveRefresh meId={user.id} meName={user.name} />
      <HelpBot />
      <aside className="sticky top-0 z-10 min-w-0 border-b border-line bg-bg/85 backdrop-blur lg:h-dvh lg:w-60 lg:shrink-0 lg:transition-[width] lg:duration-200 group-data-[collapsed=true]/shell:lg:w-[72px] lg:border-r lg:border-b-0 lg:bg-bg">
        <div className="flex h-full flex-col gap-5 lg:p-3">
          <div className="flex items-center justify-between gap-3 px-4 pt-3 lg:px-2 lg:pt-2 group-data-[collapsed=true]/shell:lg:flex-col group-data-[collapsed=true]/shell:lg:px-0">
            <Logo panel={panel} />
            <SidebarToggle />
            <div className="flex shrink-0 items-center gap-2 lg:hidden"><Pwa />{user.role !== "admin" && <Notifications id="m" />}<StatusPicker compact /><ThemeToggle /><UserMenu switchTo={switchTo} /></div>
          </div>
          <div className="-mb-3 px-3 lg:mb-0 lg:px-0"><GlobalSearch links={links} /></div>
          <Nav links={links} />
          <div className="mt-auto hidden items-center gap-3 rounded-xl border border-line bg-surface p-2.5 lg:flex group-data-[collapsed=true]/shell:lg:justify-center group-data-[collapsed=true]/shell:lg:p-1.5">
            <UserMenu switchTo={switchTo} />
            <div className="min-w-0 leading-tight group-data-[collapsed=true]/shell:lg:hidden">
              <div className="truncate text-sm font-medium">{user.name}</div>
              <div className="text-xs text-muted capitalize">{user.role === "hr" ? "HR" : user.role.replace("_", " ")}</div>
            </div>
            <div className="ml-auto group-data-[collapsed=true]/shell:lg:hidden"><StatusPicker compact /></div>
          </div>
        </div>
      </aside>
      <main id="main" tabIndex={-1} className="min-w-0 flex-1 px-4 py-6 outline-none md:px-10 md:py-10 lg:pt-4">
        {/* own row, not absolute: would collide with PageHeader actions on the right */}
        <div className="mb-4 hidden items-center justify-end gap-2 lg:flex"><Pwa />{user.role !== "admin" && <Notifications id="d" />}<ShortcutsButton /><ThemeToggle /></div>
        <div className="rise mx-auto max-w-6xl">{children}</div>
      </main>
    </div>
  );
}

export function PageHeader({ title, sub, children }: { title: string; sub?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="h1">{title}</h1>
        {sub && <p className="mt-1 text-sm text-muted">{sub}</p>}
      </div>
      {children && <div className="flex flex-wrap gap-2">{children}</div>}
    </header>
  );
}

export function Gate({ icon, title, children, action }: { icon?: React.ReactNode; title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <main className="relative grid min-h-dvh place-items-center p-6">
      <ThemeToggle className="absolute top-4 right-4" />
      <div className="card rise w-full max-w-md p-8 text-center">
        <div className="mx-auto mb-5 grid size-12 place-items-center rounded-xl bg-primary-soft text-text">
          {icon ?? <ShieldOff className="size-6" />}
        </div>
        <h1 className="mb-2 text-xl font-semibold tracking-tight">{title}</h1>
        <div className="space-y-4 text-sm text-muted">{children}</div>
        {action ?? (
          <SignOutButton>
            <button className="btn mt-6"><LogOut /> Sign out</button>
          </SignOutButton>
        )}
      </div>
    </main>
  );
}

export function NoAccess() {
  return (
    <Gate title="No access">
      <p>This account isn&apos;t linked to an active employee. Ask an admin to invite the email you signed in with.</p>
    </Gate>
  );
}
