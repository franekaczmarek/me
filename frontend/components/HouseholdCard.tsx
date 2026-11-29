"use client";

import { useEffect, useState } from "react";
import { PALETTE, darken, lighten, withAlpha } from "@/lib/colors";
import { type Household, type Member, householdsApi, inviteLink } from "@/lib/households";

const card =
  "flex flex-col gap-4 rounded-3xl border border-stone-100 bg-white p-6 shadow-[0_8px_30px_rgba(120,100,80,0.06)] dark:border-zinc-800 dark:bg-zinc-900";
const primary =
  "rounded-full bg-gradient-to-r from-[#ff7a6b] to-[#ffa36c] px-5 py-2 text-sm font-semibold text-white shadow-[0_6px_18px_rgba(255,122,107,0.35)] transition-transform hover:-translate-y-0.5 disabled:opacity-50";
const secondary =
  "rounded-full border border-stone-200 bg-white px-4 py-1.5 text-sm font-medium text-stone-700 shadow-sm hover:bg-stone-50 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700";
const textButton = "text-xs font-medium text-stone-500 hover:text-[#e0574a] dark:text-zinc-400";
const input =
  "rounded-full border border-stone-200 bg-white px-4 py-2 text-sm outline-none focus:border-[#ff7a6b] dark:border-zinc-700 dark:bg-zinc-950";

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });

function Avatar({ member }: { member: Pick<Member, "name" | "color"> }) {
  return (
    <span
      aria-hidden
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-semibold text-(--label) dark:text-(--label-dark)"
      style={
        {
          backgroundColor: withAlpha(member.color, 0.18),
          "--label": darken(member.color, 0.45),
          "--label-dark": lighten(member.color, 0.45),
        } as React.CSSProperties
      }
    >
      {member.name.charAt(0).toUpperCase() || "?"}
    </span>
  );
}

// Settings → Household: create one, invite people with a link, pick your colour, leave.
export function HouseholdCard() {
  const [household, setHousehold] = useState<Household | null | undefined>(undefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let current = true;
    householdsApi
      .mine()
      .then((h) => {
        if (!current) return;
        setHousehold(h);
        setLoadError(null);
      })
      .catch((e: Error) => current && setLoadError(e.message));
    return () => {
      current = false;
    };
  }, [reload]);

  /** Runs a change, then shows the household as the server has it now. */
  async function act(action: () => Promise<unknown>): Promise<boolean> {
    setError(null);
    setPending(true);
    try {
      const result = await action();
      const next = result && typeof result === "object" && "members" in result ? (result as Household) : await householdsApi.mine();
      setHousehold(next);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setPending(false);
    }
  }

  if (household === undefined) {
    return (
      <section aria-label="Household" className={card}>
        <h2 className="text-lg font-semibold text-stone-800 dark:text-zinc-100">Household</h2>
        {loadError ? (
          <p className="text-sm text-[#e0475e]">
            Could not load your household: {loadError}{" "}
            <button type="button" className="font-medium underline" onClick={() => setReload((n) => n + 1)}>
              Try again
            </button>
          </p>
        ) : (
          <p className="text-sm text-stone-500">Loading…</p>
        )}
      </section>
    );
  }

  return (
    <section aria-label="Household" id="household" className={card}>
      <div>
        <h2 className="text-lg font-semibold text-stone-800 dark:text-zinc-100">Household</h2>
        <p className="text-xs text-stone-500 dark:text-zinc-400">
          People you live with. Later you can share tasks and a budget with them.
        </p>
      </div>
      {error && (
        <p role="alert" className="rounded-2xl bg-[#fff6f4] px-4 py-2 text-sm text-[#c2412f] dark:bg-[#3a1d19] dark:text-[#ffb3a8]">
          {error}
        </p>
      )}
      {household ? (
        <HouseholdDetails household={household} pending={pending} act={act} />
      ) : (
        <CreateHousehold pending={pending} onCreate={(name) => act(() => householdsApi.create(name))} />
      )}
    </section>
  );
}

function CreateHousehold({ pending, onCreate }: { pending: boolean; onCreate: (name: string) => void }) {
  const [name, setName] = useState("Home");
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) onCreate(name.trim());
      }}
    >
      <label className="flex flex-1 flex-col gap-1 text-sm">
        <span className="font-medium text-stone-700 dark:text-zinc-300">Household name</span>
        <input className={input} value={name} maxLength={60} required onChange={(e) => setName(e.target.value)} />
      </label>
      <button type="submit" className={primary} disabled={pending || !name.trim()}>
        Create household
      </button>
    </form>
  );
}

type Act = (action: () => Promise<unknown>) => Promise<boolean>;

function HouseholdDetails({ household, pending, act }: { household: Household; pending: boolean; act: Act }) {
  const owner = household.my_role === "owner";
  const me = household.members.find((m) => m.is_me);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null); // user id to remove, or "leave"
  const [copied, setCopied] = useState<string | null>(null);

  async function copy(code: string) {
    try {
      await navigator.clipboard.writeText(inviteLink(code));
      setCopied(code);
    } catch {
      setCopied(null); // the link stays visible to copy by hand
    }
  }

  return (
    <div className="flex flex-col gap-5">
      {renaming === null ? (
        <div className="flex items-center gap-3">
          <p className="text-base font-semibold text-stone-800 dark:text-zinc-100">{household.name}</p>
          {owner && (
            <button type="button" className={textButton} onClick={() => setRenaming(household.name)}>
              Rename
            </button>
          )}
        </div>
      ) : (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const name = renaming.trim();
            if (name) act(() => householdsApi.rename(name)).then((ok) => ok && setRenaming(null));
          }}
        >
          <input
            aria-label="Household name"
            className={input}
            value={renaming}
            maxLength={60}
            autoFocus
            onChange={(e) => setRenaming(e.target.value)}
          />
          <button type="submit" className={secondary} disabled={pending || !renaming.trim()}>
            Save
          </button>
          <button type="button" className={textButton} onClick={() => setRenaming(null)}>
            Cancel
          </button>
        </form>
      )}

      <ul aria-label="Members" className="flex flex-col gap-3">
        {household.members.map((m) => (
          <li key={m.user_id} className="flex items-center gap-3">
            <Avatar member={m} />
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-2 text-sm font-medium text-stone-800 dark:text-zinc-100">
                <span className="truncate">{m.name}</span>
                {m.is_me && <span className="text-xs font-normal text-stone-500">(you)</span>}
                {m.role === "owner" && (
                  <span className="rounded-full bg-[#f2c14e]/20 px-2 py-0.5 text-[11px] font-medium text-[#8a6a10] dark:text-[#f5d98a]">
                    Owner
                  </span>
                )}
              </p>
              {m.email && <p className="truncate text-xs text-stone-500 dark:text-zinc-400">{m.email}</p>}
            </div>
            {owner && !m.is_me &&
              (confirm === m.user_id ? (
                <span className="flex items-center gap-2 text-xs">
                  <span className="text-stone-500">Remove {m.name}?</span>
                  <button
                    type="button"
                    className="font-semibold text-[#e0475e]"
                    disabled={pending}
                    onClick={() => act(() => householdsApi.removeMember(m.user_id)).then((ok) => ok && setConfirm(null))}
                  >
                    Remove
                  </button>
                  <button type="button" className={textButton} onClick={() => setConfirm(null)}>
                    Cancel
                  </button>
                </span>
              ) : (
                <button type="button" className={textButton} onClick={() => setConfirm(m.user_id)}>
                  Remove
                </button>
              ))}
          </li>
        ))}
      </ul>

      {me && (
        <div className="flex flex-col gap-2">
          <p className="text-xs font-medium text-stone-500 dark:text-zinc-400">Your colour</p>
          <div className="flex flex-wrap gap-2">
            {PALETTE.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`Colour ${c}`}
                aria-pressed={me.color.toLowerCase() === c}
                disabled={pending}
                onClick={() => act(() => householdsApi.setColor(c))}
                className="h-7 w-7 rounded-full ring-offset-2 ring-offset-white aria-pressed:ring-2 aria-pressed:ring-stone-700 dark:ring-offset-zinc-900 dark:aria-pressed:ring-zinc-200"
                style={{ backgroundColor: c }}
              />
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm font-medium text-stone-700 dark:text-zinc-200">Invite someone</p>
          <button type="button" className={secondary} disabled={pending} onClick={() => act(() => householdsApi.invite())}>
            Create invite link
          </button>
        </div>
        <p className="text-xs text-stone-500 dark:text-zinc-400">
          A link works once and for 7 days. Whoever opens it joins after logging in or signing up.
        </p>
        {household.invites.length > 0 && (
          <ul aria-label="Open invites" className="flex flex-col gap-2">
            {household.invites.map((i) => (
              <li key={i.code} className="flex flex-wrap items-center gap-2 rounded-2xl bg-stone-50 px-3 py-2 dark:bg-zinc-800">
                <input
                  readOnly
                  aria-label="Invite link"
                  value={inviteLink(i.code)}
                  onFocus={(e) => e.target.select()}
                  className="min-w-0 basis-full bg-transparent font-mono text-xs text-stone-700 outline-none sm:flex-1 sm:basis-auto dark:text-zinc-200"
                />
                <span className="mr-auto text-xs text-stone-500 sm:mr-0">until {day(i.expires_at)}</span>
                <button type="button" className={textButton} onClick={() => copy(i.code)}>
                  {copied === i.code ? "Copied" : "Copy"}
                </button>
                <button
                  type="button"
                  className={textButton}
                  disabled={pending}
                  onClick={() => act(() => householdsApi.revokeInvite(i.code))}
                >
                  Revoke
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="border-t border-stone-100 pt-4 dark:border-zinc-800">
        {confirm === "leave" ? (
          <span className="flex flex-wrap items-center gap-3 text-sm">
            <span className="text-stone-600 dark:text-zinc-300">
              {household.members.length === 1
                ? "You are the last member: the household will be deleted."
                : "Leave this household?"}
            </span>
            <button
              type="button"
              className="font-semibold text-[#e0475e]"
              disabled={pending}
              onClick={() => act(() => householdsApi.leave()).then((ok) => ok && setConfirm(null))}
            >
              Leave
            </button>
            <button type="button" className={textButton} onClick={() => setConfirm(null)}>
              Cancel
            </button>
          </span>
        ) : (
          <button type="button" className={textButton} onClick={() => setConfirm("leave")}>
            Leave household
          </button>
        )}
      </div>
    </div>
  );
}
