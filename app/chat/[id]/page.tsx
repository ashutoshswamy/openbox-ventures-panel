import { Fragment } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Bot, Building2, Check, CheckCheck, Eye, Globe, Hash, KeyRound, Lock, Megaphone, Phone, SendHorizontal, Users, Video } from "lucide-react";
import { pageMe, sameSide } from "@/lib/me";
import { adminDb, db } from "@/lib/supabase";
import { CALL_AUDIO, CALL_ENDED, DEFAULT_TZ, dmName, fmtDate, fmtTime, splitPost, todayIn } from "@/lib/util";
import { ActionForm } from "@/components/action-form";
import { AttachInput } from "@/components/attach-input";
import { MemberList } from "@/components/member-list";
import { MentionInput } from "@/components/mention-input";
import { ReplyButton, ReplyField, ReplyProvider } from "@/components/reply";
import { Reactions } from "@/components/reactions";
import { Attachment } from "@/components/attachment";
import { Avatar, tintFor } from "@/components/avatar";
import { CallButton, CallCard, Ended } from "@/components/call-button";
import { endCall, markRead, sendMessage } from "@/app/(employee)/actions";
import { unlockDms } from "@/app/chat/actions";
import { dms } from "@/lib/dm-unlock";

export const metadata = { title: "Chat" };

const callUrl = (text: string) => text.match(/https:\/\/meet\.jit\.si\/\S+/)?.[0];

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function Body({ text, mine, channelId, liveCall, myName, sentAt, tags }: { text: string; mine: boolean; channelId: string; liveCall: string | null; myName: string; sentAt: string; tags: RegExp | null }) {
  const call = callUrl(text);
  const audio = text.startsWith(CALL_AUDIO);
  const Icon = audio ? Phone : Video;
  const icon = <span className={`grid size-8 shrink-0 place-items-center rounded-full ${mine ? "bg-primary-fg/15" : "bg-surface"}`}><Icon className="size-4" /></span>;
  if (call && text.startsWith(CALL_ENDED))
    return <p className="flex items-center gap-3 py-1 font-medium">{icon} Ended the call</p>;
  if (call && call === liveCall)
    return (
      <CallCard url={call} audio={audio} name={myName} startedAt={sentAt} icon={icon} endForm={
        <ActionForm action={endCall}>
          <input type="hidden" name="channel_id" value={channelId} />
          <input type="hidden" name="url" value={call} />
          <button className={`rounded-lg px-2.5 py-1 text-xs font-medium ${mine ? "bg-primary-fg/15" : "bg-surface"}`}>End call</button>
        </ActionForm>
      } />
    );
  if (call) return <Ended icon={icon} audio={audio} />;
  return (
    <p className="break-words whitespace-pre-wrap">
      {text.split(/(https?:\/\/\S+)/g).map((part, i) =>
        i % 2 ? <a key={i} href={part} target="_blank" rel="noreferrer" className="underline underline-offset-2">{part}</a>
          : tags ? part.split(tags).map((t, j) => j % 2 ? <span key={j} className={`rounded px-1 font-medium ${tintFor(t.slice(1))} ${t === `@${myName}` ? "ring-1 ring-amber-400" : ""}`}>{t}</span> : t) : part,
      )}
    </p>
  );
}

// One-line text for a quoted / replied-to message.
const snippet = (m: Msg) => (m.body ? (callUrl(m.body) ? "Video call" : m.body.slice(0, 120)) : "Attachment");

const dayOf = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: DEFAULT_TZ }).format(new Date(iso));

function Day({ day }: { day: string }) {
  return (
    <li className="my-4 flex items-center gap-3 text-xs font-medium text-muted" role="separator">
      <span className="h-px flex-1 bg-line" />
      {day === todayIn() ? "Today" : fmtDate(day)}
      <span className="h-px flex-1 bg-line" />
    </li>
  );
}

// Only the newest call can still be live (CallCard then checks who's in it), until someone ends it. Messages are newest-first.
function liveCallOf(messages: Msg[]) {
  const latest = messages.find((m) => m.body && callUrl(m.body));
  if (!latest?.body || latest.body.startsWith(CALL_ENDED)) return null;
  return callUrl(latest.body) ?? null;
}

function Tick({ state }: { state: "sent" | "delivered" | "read" }) {
  const cls = `ml-1 inline size-3.5 align-[-2px] ${state === "read" ? "text-sky-300 dark:text-blue-700" : "opacity-70"}`;
  return state === "sent" ? <Check className={cls} aria-label="Sent" /> : <CheckCheck className={cls} aria-label={state === "read" ? "Read" : "Delivered"} />;
}

type Msg = { id: string; body: string | null; attachment_path: string | null; created_at: string; sender_id: string | null; reply_to: string | null; reactions: { emoji: string; employee_id: string }[]; sender: { full_name: string; avatar_url: string | null } | null };

export default async function Channel({ params }: PageProps<"/chat/[id]">) {
  const { id } = await params;
  const me = await pageMe();
  const sb = db();
  const [{ data: channels }, { data, error: loadError }, { data: meta }] = await Promise.all([
    sb.rpc("my_channels"),
    sb.from("messages").select("id, body, attachment_path, created_at, sender_id, reply_to, reactions:message_reactions(emoji, employee_id), sender:employees!messages_sender_id_fkey(full_name, avatar_url)").eq("channel_id", id).order("created_at", { ascending: false }).limit(100),
    sb.from("channels").select("id, type, name, announcements, department_id, office_id, members:channel_members(employee_id, last_read_at, employee:employees(full_name, avatar_url))").eq("id", id).maybeSingle(),
  ]);
  type Ch = { id: string; type: string; name: string | null; announcements: boolean; avatar_url: string | null; peer_id?: string | null };
  let channel = (channels as Ch[] | null)?.find((c) => c.id === id);
  // admins read any channel they're not in, DMs between employees included (RLS: admin_read), without joining it
  // HR sees group chats they're not in only to manage who's in them (RLS: hr_read), never their messages
  const viewOnly = !channel && (me.role === "admin" || me.role === "hr");
  if (viewOnly && meta) channel = { ...meta, name: meta.type === "dm" ? dmName(meta.members as never) : meta.name, avatar_url: null };
  if (!channel || !meta) notFound();
  const hrOnly = viewOnly && me.role === "hr";
  // someone else's DM: admin re-enters their password first
  if (viewOnly && channel.type === "dm" && !(await dms.unlocked(me.id)))
    return (
      <div className="m-auto w-full max-w-sm space-y-4 p-6">
        <Link href="/chat" className="btn btn-ghost -ml-2 md:hidden"><ArrowLeft /> Conversations</Link>
        <h2 className="h2"><Lock /> {channel.name}</h2>
        <p className="text-sm text-muted">This is a private conversation between other people. Enter your account password to read it.</p>
        <ActionForm action={unlockDms} className="flex gap-2">
          <input type="password" name="password" required autoComplete="current-password" aria-label="Account password" className="input h-10 flex-1" />
          <button className="btn btn-primary h-10"><KeyRound /> View</button>
        </ActionForm>
      </div>
    );
  // tagging: people in this chat; admins only for admins and HR. Group/DM = its members; department/office = everyone in it; company channels = everyone.
  const members = (meta.members as unknown as { employee_id: string; employee: { full_name: string; avatar_url: string | null } | null }[]).filter((m) => m.employee);
  const photo = new Map(members.map((m) => [m.employee!.full_name, m.employee!.avatar_url])); // for the member list
  const idOf = new Map(members.map((m) => [m.employee!.full_name, m.employee_id])); // for the member list
  let people = members.map((m) => m.employee!.full_name);
  if (meta.type === "department" || meta.type === "office" || meta.type === "global" || meta.announcements) {
    let q = sb.from("employees").select("id, full_name, avatar_url").eq("active", true).not("clerk_user_id", "is", null);
    if (meta.type === "department" && !meta.announcements) q = q.eq("department_id", meta.department_id!);
    else if (meta.type === "office" && !meta.announcements) q = q.eq("office_id", meta.office_id!);
    const found = (await q).data ?? [];
    for (const p of found) { idOf.set(p.full_name, p.id); photo.set(p.full_name, p.avatar_url); }
    people = [...found.map((p) => p.full_name), ...people]; // + people an admin/HR added from outside
  }
  // admins aren't members (RLS hides them), so only admins and HR get them (names only) in the taggable list
  if (me.role === "admin" || me.role === "hr") {
    const { data: admins } = await adminDb().from("employees").select("id, full_name, avatar_url").eq("role", "admin").eq("active", true);
    for (const a of admins ?? []) { idOf.set(a.full_name, a.id); photo.set(a.full_name, a.avatar_url); }
    people.push(...(admins ?? []).map((a) => a.full_name));
  }
  const roster = [...new Set(people)].sort(); // everyone in the chat, me included
  people = roster.filter((n) => n !== me.full_name); // taggable
  const mention = [...people, me.full_name].sort((a, b) => b.length - a.length); // longest first so "Ann Lee" wins over "Ann"
  const tags = new RegExp(`(@(?:${mention.map(esc).join("|")}))`, "g");
  // admins and HR can add people to group, department and office chats, whatever the person's own department/office
  const canAdd = (me.role === "admin" || me.role === "hr") && ["group", "department", "office"].includes(channel.type) && !channel.announcements;
  let addable: { id: string; full_name: string }[] = [];
  if (canAdd) {
    const inChat = new Set(members.map((m) => m.employee_id));
    const { data: all } = await sb.from("employees").select("id, full_name").eq("active", true).not("clerk_user_id", "is", null).or("role.is.null,role.neq.admin").order("full_name");
    addable = (await sameSide(me, all ?? [])).filter((e) => !inChat.has(e.id));
  }
  if (!viewOnly) await markRead(id);
  const messages = (data ?? []) as unknown as Msg[];
  // ticks: no other member rows = sent; rows exist = delivered; every other member read past it = read (channel_members is not realtime, so this updates on refresh)
  const others = (meta.members as unknown as { employee_id: string; last_read_at: string | null }[]).filter((m) => m.employee_id !== me.id);
  const ticks = !viewOnly && !channel.announcements;
  const stateOf = (at: string) => (!others.length ? "sent" : others.every((o) => o.last_read_at && o.last_read_at >= at) ? "read" : "delivered");
  // RLS hides admin rows from everyone else; look up just their name + photo so admin messages show who sent them (never email/phone)
  const hidden = [...new Set(messages.filter((m) => m.sender_id && !m.sender).map((m) => m.sender_id!))];
  if (hidden.length) {
    const { data: rows } = await adminDb().from("employees").select("id, full_name, avatar_url").in("id", hidden);
    const by = new Map((rows ?? []).map((r) => [r.id, r]));
    for (const m of messages) if (m.sender_id && !m.sender) m.sender = by.get(m.sender_id) ?? null;
  }
  const byId = new Map(messages.map((m) => [m.id, m]));
  const name = channel.name ?? "Unnamed";
  const liveCall = viewOnly && !(me.role === "admin" && channel.type !== "dm") ? null : liveCallOf(messages);

  return (
    <ReplyProvider>
      <header className="flex h-16 shrink-0 items-center gap-3 border-b border-line px-4">
        <Link href="/chat" className="btn btn-ghost btn-icon md:hidden" title="Back" aria-label="Back to conversations"><ArrowLeft /></Link>
        {channel.announcements ? (
          <span className="grid size-9 place-items-center rounded-lg bg-primary text-primary-fg"><Megaphone className="size-4" /></span>
        ) : channel.type === "dm" ? (
          <Avatar name={name} src={channel.avatar_url} size="size-9" userId={channel.peer_id} />
        ) : (
          <span className="grid size-9 place-items-center rounded-lg bg-surface-2 text-muted">{channel.type === "department" ? <Users className="size-4" /> : channel.type === "office" ? <Building2 className="size-4" /> : channel.type === "global" ? <Globe className="size-4" /> : <Hash className="size-4" />}</span>
        )}
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-semibold">{name}</h2>
          <p className="text-xs text-muted">
            {channel.announcements ? "Company-wide, posted by admins and managers" : channel.type === "dm" ? "Direct message" : channel.type === "department" ? "Department channel" : channel.type === "office" ? "Everyone in this office" : channel.type === "global" ? "Everyone in the company" : "Group"}
          </p>
        </div>
        {channel.type !== "dm" && !channel.announcements && <MemberList names={roster} ids={Object.fromEntries(idOf)} photos={Object.fromEntries(photo)} me={me.full_name} channelId={canAdd ? id : undefined} addable={canAdd ? addable : undefined} />}
        {(!viewOnly || (me.role === "admin" && channel.type !== "dm")) && !channel.announcements && <CallButton channelId={id} name={me.full_name} />}
      </header>

      <ol className="flex min-h-0 flex-1 flex-col-reverse gap-1 overflow-y-auto px-4 py-4 md:px-6">
        {channel.announcements && messages.map((m) => {
          const [title, text] = splitPost(m.body ?? "");
          const auto = !m.sender_id;
          return (
            <li key={m.id} className="mx-auto mt-3 w-full max-w-2xl">
              {auto ? (
                <div className="flex items-center gap-2 rounded-xl bg-surface-2/70 px-3 py-2 text-sm text-muted">
                  <Bot className="size-4 shrink-0" /> <span className="flex-1">{text}</span>
                  <span className="text-[11px] tabular-nums">{fmtDate(m.created_at.slice(0, 10))}</span>
                </div>
              ) : (
                <div className="rounded-2xl border border-line bg-surface p-4">
                  {title && <h3 className="font-semibold">{title}</h3>}
                  <p className={`text-sm whitespace-pre-wrap ${title ? "mt-1 text-muted" : ""}`}>{text}</p>
                  {m.attachment_path && <Attachment id={m.id} path={m.attachment_path} chip="bg-surface-2" />}
                  <p className="mt-2 text-xs text-muted">{m.sender?.full_name ?? "Open Box Ventures"} · {fmtDate(m.created_at.slice(0, 10))} {fmtTime(m.created_at)}</p>
                </div>
              )}
            </li>
          );
        })}
        {!channel.announcements && !hrOnly && messages.map((m, i) => {
          const mine = m.sender_id === me.id;
          const older = messages[i + 1];
          const first = !older || older.sender_id !== m.sender_id; // first of a run (list is newest-first)
          const who = m.sender?.full_name ?? "Former employee";
          const day = dayOf(m.created_at);
          const newDay = !older || dayOf(older.created_at) !== day;
          const quoted = m.reply_to ? byId.get(m.reply_to) : undefined;
          const quotedWho = quoted ? (quoted.sender_id === me.id ? "You" : quoted.sender?.full_name ?? "Former employee") : "";
          return (
            <Fragment key={m.id}>
            <li id={`m-${m.id}`} className={`group flex scroll-mt-4 items-end gap-2 ${mine ? "flex-row-reverse" : ""} ${first || newDay ? "mt-3" : ""} ${i === 0 ? "rise" : ""}`}>
              {!mine && (first || newDay ? <Avatar name={who} src={m.sender?.avatar_url} size="size-7 text-[11px]" userId={m.sender_id} /> : <span className="w-7 shrink-0" />)}
              <div className={`relative max-w-[75%] ${mine ? "items-end" : "items-start"} flex flex-col`}>
                {!mine && (first || newDay) && <span className="mb-1 ml-1 text-xs font-medium text-muted">{who}</span>}
                <div className={`rounded-2xl px-3.5 py-2 text-sm leading-relaxed ${mine ? "rounded-br-md bg-primary text-primary-fg" : "rounded-bl-md bg-surface-2"}`}>
                  {m.reply_to && (
                    <a href={quoted ? `#m-${quoted.id}` : undefined} className={`mb-1.5 block rounded-lg border-l-4 px-2.5 py-1 text-xs leading-tight ${mine ? "border-primary-fg/60 bg-primary-fg/15" : "border-primary bg-surface"}`}>
                      <span className="block font-semibold">{quoted ? quotedWho : "Message"}</span>
                      <span className="line-clamp-2 opacity-80">{quoted ? snippet(quoted) : "Original message unavailable"}</span>
                    </a>
                  )}
                  {m.body && <Body tags={tags} text={m.body} mine={mine} channelId={id} liveCall={liveCall} myName={me.full_name} sentAt={m.created_at} />}
                  {m.attachment_path && <Attachment id={m.id} path={m.attachment_path} chip={mine ? "bg-primary-fg/15" : "bg-surface"} />}
                  <div className={`mt-0.5 text-right text-[11px] tabular-nums ${mine ? "opacity-70" : "text-muted"}`}>{fmtTime(m.created_at)}{mine && ticks && <Tick state={stateOf(m.created_at)} />}</div>
                </div>
                <Reactions id={m.id} channelId={id} reactions={m.reactions ?? []} meId={me.id} mine={mine} canReact={!viewOnly} />
              </div>
              <ReplyButton id={m.id} who={mine ? "You" : who} text={snippet(m)} />
            </li>
            {newDay && <Day day={day} />}
            </Fragment>
          );
        })}
        {loadError && <li className="error m-auto" role="alert">Couldn&apos;t load messages: {loadError.message}</li>}
        {hrOnly && <li className="empty m-auto"><Users />You can manage who is in this chat, but its messages are private to its members.</li>}
        {!hrOnly && !loadError && !messages.length && <li className="empty m-auto"><Hash />No messages yet. Say hello.</li>}
      </ol>

      {hrOnly ? null : channel.announcements ? (
        me.role === "admin" || me.role === "manager" || me.role === "branch_head" || me.role === "hr" ? (
          <div className="flex justify-center border-t border-line p-3">
            <Link href={me.role === "hr" ? "/hr/announcements" : "/admin/announcements"} className="btn btn-primary"><Megaphone /> Post an announcement</Link>
          </div>
        ) : (
          <p className="flex items-center justify-center gap-2 border-t border-line p-4 text-sm text-muted">
            <Lock className="size-4" /> Only admins, managers, branch heads and HR post here. Questions? Use Report an issue.
          </p>
        )
      ) : (
      <ActionForm action={sendMessage} className="flex flex-wrap items-center gap-1 px-3 pb-3 md:px-6 md:pb-4">
        <input type="hidden" name="channel_id" value={id} />
        <ReplyField />
        <div className="flex w-full items-center gap-1 rounded-xl border border-line bg-surface p-1 pl-1.5 transition focus-within:border-text/40 focus-within:ring-3 focus-within:ring-text/10">
          <AttachInput name="attachment" />
          <MentionInput name="body" people={people} autoComplete="off" aria-label={`Message ${name}`} placeholder={`Message ${name}`} className="h-9 min-w-0 flex-1 bg-transparent px-1 text-sm placeholder:text-muted focus:outline-none" />
          <button className="btn btn-primary btn-icon" title="Send" aria-label="Send"><SendHorizontal /></button>
        </div>
        {/* disclosure: admins can read every chat (RLS: admin_read) */}
        {me.role !== "admin" && <p className="flex w-full items-center gap-1.5 px-1 pt-1 text-xs text-muted"><Eye className="size-3.5" /> Admins can view this conversation.</p>}
      </ActionForm>
      )}
    </ReplyProvider>
  );
}
