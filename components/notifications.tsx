import { cache } from "react";
import { Bell, CheckCheck } from "lucide-react";
import { db } from "@/lib/supabase";
import { fmtDate, fmtTime } from "@/lib/util";
import { openNotification, readAllNotifications } from "@/app/notification-actions";
import { ActionForm } from "./action-form";
import { HidePopover } from "./live-refresh";

// RLS: own notifications. Cached per request: the shell renders the bell twice (phone header, desktop toolbar).
const latest = cache(async () => (await db().from("notifications").select("id, body, href, read_at, created_at").order("created_at", { ascending: false }).limit(20)).data ?? []);

// Bell + native popover list. LiveRefresh re-renders it (and shows a browser notification) when a new one arrives.
export async function Notifications({ id }: { id: string }) {
  const items = await latest();
  const unread = items.filter((n) => !n.read_at).length;
  const pop = `notifications-${id}`;
  return (
    <>
      <button popoverTarget={pop} className="btn btn-ghost btn-icon relative" title="Notifications" aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}>
        <Bell />
        {unread > 0 && <span className="absolute top-1 right-1 grid min-w-4 place-items-center rounded-full bg-red px-1 text-[10px] leading-4 font-semibold text-white tabular-nums">{unread > 9 ? "9+" : unread}</span>}
      </button>
      <div id={pop} popover="auto" className="inset-auto top-16 right-4 m-0 max-h-[70dvh] w-[min(24rem,calc(100vw-2rem))] overflow-y-auto rounded-2xl border border-line bg-surface p-2 text-text shadow-lg">
        <div className="flex items-center justify-between px-2 py-1.5">
          <h2 className="text-sm font-semibold">Notifications</h2>
          {unread > 0 && <ActionForm action={readAllNotifications} success={false}><button className="btn btn-ghost h-8 text-xs"><CheckCheck /> Mark all read</button></ActionForm>}
        </div>
        {items.length ? (
          <HidePopover id={pop}><ul>
            {items.map((n) => (
              <li key={n.id}>
                <ActionForm action={openNotification} success={false}>
                  <input type="hidden" name="id" value={n.id} />
                  <input type="hidden" name="href" value={n.href ?? ""} />
                  <button className="flex w-full items-start gap-2.5 rounded-lg px-2 py-2 text-left hover:bg-surface-2">
                    <span className={`mt-1.5 size-2 shrink-0 rounded-full ${n.read_at ? "bg-transparent" : "bg-primary"}`} aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className={`block text-sm leading-snug break-words ${n.read_at ? "text-muted" : ""}`}>{n.body}</span>
                      <span className="text-xs text-muted">{fmtDate(n.created_at.slice(0, 10))} {fmtTime(n.created_at)}</span>
                    </span>
                  </button>
                </ActionForm>
              </li>
            ))}
          </ul></HidePopover>
        ) : (
          <p className="px-2 py-6 text-center text-sm text-muted">You&apos;re all caught up.</p>
        )}
      </div>
    </>
  );
}
