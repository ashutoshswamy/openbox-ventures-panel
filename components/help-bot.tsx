"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Bot, Loader2, RotateCcw, Send, X } from "lucide-react";
import { askHelp, type HelpMessage } from "@/app/help-actions";

const SUGGESTIONS = ["How do I apply for leave?", "I forgot to check in yesterday", "Where are my payslips?", "How do I start a video call?"];

// "Help assistant" panel (native popover). Answers come from app/help-actions.ts, rendered as Markdown.
export function HelpBot() {
  const [messages, setMessages] = useState<HelpMessage[]>([]);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const input = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);

  // braces: newer browsers return a Promise from scrollIntoView, which React would call as the cleanup
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [messages, pending]);

  function ask(text: string) {
    const q = text.trim();
    if (!q || pending) return;
    const next: HelpMessage[] = [...messages, { role: "user", content: q }];
    setMessages(next);
    setError("");
    if (input.current) input.current.value = "";
    start(async () => {
      const res = await askHelp(next).catch(() => ({ error: "Couldn't reach the help assistant. Try again." }));
      if ("error" in res) setError(res.error);
      else setMessages([...next, { role: "assistant", content: res.text }]);
    });
  }

  return (
    <>
      {/* floating launcher, bottom-right like a standard chat widget; the incoming-call dialog (z-50) covers it while ringing */}
      <button popoverTarget="help-bot" className="fixed right-4 bottom-4 z-40 grid size-14 place-items-center rounded-full bg-primary text-primary-fg shadow-lg transition-transform hover:scale-105 [&_svg]:size-6" aria-label="Help assistant" title="Help assistant"><Bot /></button>
      <div id="help-bot" popover="auto" aria-label="Help assistant" className="inset-auto right-4 bottom-22 m-0 flex h-[min(34rem,calc(100dvh-8rem))] w-[min(24rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-line bg-surface text-text shadow-lg [&:not(:popover-open)]:hidden">
        <div className="flex items-center justify-between border-b border-line px-3 py-2">
          <h2 className="flex items-center gap-2 text-sm font-semibold"><Bot className="size-4" /> Help assistant</h2>
          <div className="flex">
            {messages.length > 0 && <button className="btn btn-ghost btn-icon" onClick={() => { setMessages([]); setError(""); }} aria-label="New chat" title="New chat"><RotateCcw /></button>}
            <button popoverTarget="help-bot" popoverTargetAction="hide" className="btn btn-ghost btn-icon" aria-label="Close"><X /></button>
          </div>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-3" aria-live="polite">
          {messages.length === 0 && (
            <div className="space-y-2">
              <p className="text-sm text-muted">Ask where something is or how to do it in the panel.</p>
              {SUGGESTIONS.map((s) => <button key={s} className="btn h-auto w-full justify-start py-2 text-left whitespace-normal" onClick={() => ask(s)}>{s}</button>)}
            </div>
          )}
          {messages.map((m, i) => m.role === "user"
            ? <p key={i} className="ml-auto w-fit max-w-[85%] rounded-2xl bg-primary px-3 py-2 text-sm whitespace-pre-wrap break-words text-primary-fg">{m.content}</p>
            : <div key={i} className="md max-w-[95%] rounded-2xl bg-surface-2 px-3 py-2 text-sm break-words"><Markdown remarkPlugins={[remarkGfm]}>{m.content}</Markdown></div>)}
          {pending && <p className="flex items-center gap-2 text-sm text-muted"><Loader2 className="size-4 animate-spin" /> Thinking…</p>}
          {error && <p className="text-sm text-red">{error}</p>}
          <div ref={end} />
        </div>

        <form className="flex items-end gap-2 border-t border-line p-2" onSubmit={(e) => { e.preventDefault(); ask(input.current?.value ?? ""); }}>
          <textarea
            ref={input}
            rows={1}
            maxLength={2000}
            placeholder="Ask a question…"
            aria-label="Your question"
            className="input max-h-32 resize-none"
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(e.currentTarget.value); } }}
          />
          <button className="btn btn-primary btn-icon shrink-0" disabled={pending} aria-label="Send"><Send /></button>
        </form>
      </div>
    </>
  );
}
