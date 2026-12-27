"use client";

import { useEffect, useRef, useState } from "react";
import { card, meta, primary, secondary, sectionTitle } from "@/components/styles";
import { Message } from "@/components/ui";
import { calendarApi } from "@/lib/tasks/calendar/api";
import type { ChatMessage, PlanChatState } from "@/lib/tasks/calendar/types";
import { localToday } from "@/lib/tasks/todo/api";
import { localTime } from "./PlanUpdates";

type Props = {
  /** Grows with every plan saved or deleted; `created` = it was a new one, so Claude starts the conversation. */
  plans: { version: number; created: boolean };
  /** The proposal shown in the calendar now. */
  previewing: string | null;
  onPreview: (proposal: ChatMessage | null) => void;
  /** The proposal was applied: load the page again. */
  onApplied: () => void;
};

const CLOSED: Partial<Record<ChatMessage["status"], string>> = {
  applied: "✓ Applied",
  discarded: "Discarded",
  outdated: "Out of date",
};
const small = "min-h-11 px-2 text-xs font-medium md:min-h-8";

/** Talk with Claude about the week plan. Its proposals are shown in the calendar first; only "Apply" saves them. */
export function PlanChat({ plans, previewing, onPreview, onApplied }: Props) {
  const [chat, setChat] = useState<PlanChatState | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<"asking" | "saving" | null>(null);
  /** The message on its way, shown at once. */
  const [sending, setSending] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let current = true;
    async function open() {
      const found = await calendarApi.chat(localToday());
      if (!current) return;
      setChat(found);
      if (!plans.created || !found.available || !found.has_plan || found.messages.length) return;
      setBusy("asking");
      try {
        const added = await calendarApi.say(null, localToday(), localTime());
        if (current) setChat({ ...found, messages: added });
      } finally {
        if (current) setBusy(null);
      }
    }
    open().catch((e: Error) => current && setError(e.message));
    return () => {
      current = false;
    };
  }, [plans]);

  // The newest message stays in sight; only the list scrolls, never the page.
  const count = chat?.messages.length ?? 0;
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [count, busy]);

  if (!chat?.available || !chat.has_plan) return null;

  const replace = (m: ChatMessage) => setChat((c) => c && { ...c, messages: c.messages.map((x) => (x.id === m.id ? m : x)) });

  async function act(kind: "asking" | "saving", action: () => Promise<void>) {
    setBusy(kind);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(null);
  }

  function send(e: React.FormEvent) {
    e.preventDefault();
    const said = text.trim();
    if (!said || busy) return;
    setText("");
    setSending(said);
    act("asking", async () => {
      try {
        const added = await calendarApi.say(said, localToday(), localTime());
        const proposal = added.find((m) => m.status === "open");
        // A new proposal takes the place of the one still waiting.
        const old = (m: ChatMessage): ChatMessage => (proposal && m.status === "open" ? { ...m, status: "outdated" } : m);
        setChat((c) => c && { ...c, messages: [...c.messages.map(old), ...added] });
        if (proposal) onPreview(proposal);
      } catch (err) {
        setText(said); // nothing was saved: it can be sent again
        throw err;
      } finally {
        setSending(null);
      }
    });
  }

  const apply = (m: ChatMessage) =>
    act("saving", async () => {
      try {
        replace(await calendarApi.applyProposal(m.id, localToday(), localTime()));
        onPreview(null);
        onApplied();
      } catch (err) {
        // It may be closed now (something changed since): show it as the server has it.
        const found = await calendarApi.chat(localToday()).catch(() => null);
        if (found) setChat(found);
        if (found?.messages.find((x) => x.id === m.id)?.status !== "open") onPreview(null);
        throw err;
      }
    });

  const discard = (m: ChatMessage) =>
    act("saving", async () => {
      replace(await calendarApi.discardProposal(m.id));
      if (previewing === m.id) onPreview(null);
    });

  const clear = () =>
    act("saving", async () => {
      await calendarApi.clearChat();
      setChat((c) => c && { ...c, messages: [] });
      setClearing(false);
      onPreview(null);
    });

  const bubble = "ml-8 self-end rounded-2xl bg-[#ffe9e5] px-3 py-2 text-sm whitespace-pre-wrap text-stone-900 wrap-anywhere dark:bg-[#4a2a25] dark:text-zinc-100";

  return (
    <section aria-label="Plan with Claude" className={`flex flex-col gap-3 p-4 ${card}`}>
      <header className="flex min-h-8 items-center gap-2">
        <h2 className={`mr-auto ${sectionTitle}`}>✨ Plan with Claude</h2>
        {count > 0 &&
          (clearing ? (
            <span className="flex items-center gap-1">
              <button type="button" onClick={clear} disabled={busy !== null} className={`${small} text-[#d9472f] hover:underline disabled:opacity-50 dark:text-[#ff8a7a]`}>
                Clear all
              </button>
              <button type="button" onClick={() => setClearing(false)} className={`${small} text-[#6e6e73] hover:underline dark:text-zinc-400`}>
                Keep
              </button>
            </span>
          ) : (
            <button type="button" onClick={() => setClearing(true)} disabled={busy !== null} aria-label="Clear the conversation" className={`${small} text-[#6e6e73] hover:underline disabled:opacity-50 dark:text-zinc-400`}>
              Clear
            </button>
          ))}
      </header>

      {count === 0 && !busy && (
        <p className="text-sm text-stone-600 dark:text-zinc-300">Ask for a change in your own words, e.g. “move study to the mornings” or “what could I drop on Tuesday?”.</p>
      )}
      <div ref={list} role="log" aria-label="Conversation" className="flex max-h-[26rem] flex-col gap-3 overflow-y-auto empty:hidden">
        {chat.messages.map((m) =>
          m.role === "user" ? (
            <p key={m.id} className={bubble}>
              {m.content}
            </p>
          ) : (
            <div key={m.id} className="flex flex-col gap-2">
              <p className="text-sm whitespace-pre-wrap text-stone-800 wrap-anywhere dark:text-zinc-100">{m.content}</p>
              {(m.changes.length > 0 || m.warnings.length > 0) && (
                <div className="flex flex-col gap-2 rounded-xl border border-[#e6e6ea] bg-white p-3 dark:border-zinc-700 dark:bg-zinc-950">
                  {m.changes.length > 0 && (
                    <ul aria-label="Proposed changes" className={`flex flex-col gap-1.5 text-[13px] text-stone-800 dark:text-zinc-100 ${CLOSED[m.status] && m.status !== "applied" ? "opacity-60" : ""}`}>
                      {m.changes.map((c, i) => (
                        <li key={i} className="flex gap-2 wrap-anywhere">
                          <span aria-hidden className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[#ff6b57]" />
                          <span className="min-w-0">{c}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {m.warnings.length > 0 && (
                    <ul aria-label="Warnings" className="flex flex-col gap-1 text-xs text-[#8a6610] dark:text-[#f0cf7a]">
                      {m.warnings.map((w, i) => (
                        <li key={i} className="wrap-anywhere">
                          {w}
                        </li>
                      ))}
                    </ul>
                  )}
                  {m.status === "open" && (
                    <div className="flex flex-wrap gap-2">
                      <button type="button" onClick={() => apply(m)} disabled={busy !== null} className={`${primary} max-md:h-11`}>
                        Apply
                      </button>
                      <button type="button" aria-label={previewing === m.id ? "Hide preview" : "Preview"} onClick={() => onPreview(previewing === m.id ? null : m)} className={`${secondary} max-md:h-11`}>
                        {previewing === m.id ? "Hide" : "Preview"}
                      </button>
                      <button type="button" onClick={() => discard(m)} disabled={busy !== null} className={`${secondary} max-md:h-11`}>
                        Discard
                      </button>
                    </div>
                  )}
                  {CLOSED[m.status] && <p className={meta}>{CLOSED[m.status]}</p>}
                </div>
              )}
            </div>
          ),
        )}
        {sending && <p className={bubble}>{sending}</p>}
        {busy === "asking" && (
          <p role="status" className="animate-pulse text-sm text-[#6e6e73] motion-reduce:animate-none dark:text-zinc-400">
            Claude is thinking…
          </p>
        )}
      </div>
      {error && <Message kind="error">{error}</Message>}
      <form onSubmit={send} className="flex items-end gap-2">
        <textarea
          aria-label="Message to Claude"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            // Enter sends, Shift+Enter starts a new line (and Enter that confirms an input method doesn't send).
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) send(e);
          }}
          rows={2}
          maxLength={2000}
          placeholder="What should change?"
          className="min-w-0 flex-1 resize-none rounded-[10px] border border-[#e6e6ea] bg-white px-3 py-2 text-base outline-none focus:border-[#ff6b57] md:text-sm dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
        />
        <button type="submit" disabled={busy !== null || !text.trim()} className={`${primary} max-md:h-11`}>
          Send
        </button>
      </form>
    </section>
  );
}
