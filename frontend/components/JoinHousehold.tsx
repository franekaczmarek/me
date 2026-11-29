"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { type Household, type InvitePreview, householdsApi } from "@/lib/households";
import { resetHouseholdCache } from "@/lib/useHousehold";

type State =
  | { kind: "loading" }
  | { kind: "invalid"; message: string }
  | { kind: "ready"; preview: InvitePreview; mine: Household | null };

const card =
  "mx-auto mt-12 flex w-full max-w-md flex-col items-center gap-4 rounded-3xl border border-stone-100 bg-white p-8 text-center shadow-[0_8px_30px_rgba(120,100,80,0.06)] dark:border-zinc-800 dark:bg-zinc-900";
const primary =
  "rounded-full bg-gradient-to-r from-[#ff7a6b] to-[#ffa36c] px-5 py-2 text-sm font-semibold text-white shadow-[0_6px_18px_rgba(255,122,107,0.35)] transition-transform hover:-translate-y-0.5 disabled:opacity-50";
const link = "text-sm font-medium text-[#e0574a] hover:underline";

// /join/[code]: shows where an invite leads and lets the user join.
export function JoinHousehold({ code }: { code: string }) {
  const router = useRouter();
  const [state, setState] = useState<State>({ kind: "loading" });
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let current = true;
    Promise.all([householdsApi.preview(code), householdsApi.mine()])
      .then(([preview, mine]) => current && setState({ kind: "ready", preview, mine }))
      .catch((e: Error) => current && setState({ kind: "invalid", message: e.message }));
    return () => {
      current = false;
    };
  }, [code]);

  async function join() {
    setError(null);
    setPending(true);
    try {
      await householdsApi.join(code);
      resetHouseholdCache();
      router.push("/settings#household");
    } catch (e) {
      setError((e as Error).message);
      setPending(false);
    }
  }

  if (state.kind === "loading") return <p className="mt-12 text-center text-sm text-stone-500">Loading…</p>;

  if (state.kind === "invalid") {
    return (
      <section aria-label="Invite" className={card}>
        <span aria-hidden className="text-4xl">🔗</span>
        <h1 className="text-lg font-semibold text-stone-800 dark:text-zinc-100">This invite can&apos;t be used</h1>
        <p className="text-sm text-stone-500 dark:text-zinc-400">{state.message}. Ask for a new link.</p>
        <Link href="/" className={link}>
          Go to your apps
        </Link>
      </section>
    );
  }

  const { preview, mine } = state;
  const already = mine?.id === preview.household_id;
  return (
    <section aria-label="Invite" className={card}>
      <span aria-hidden className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#ff7a6b]/15 text-2xl">
        🏡
      </span>
      <h1 className="text-lg font-semibold text-stone-800 dark:text-zinc-100">Join {preview.household_name}?</h1>
      <p className="text-sm text-stone-500 dark:text-zinc-400">
        {preview.invited_by ? `${preview.invited_by} invited you. ` : ""}
        {preview.member_count === 1 ? "1 member" : `${preview.member_count} members`} so far.
      </p>
      {error && (
        <p role="alert" className="rounded-2xl bg-[#fff6f4] px-4 py-2 text-sm text-[#c2412f] dark:bg-[#3a1d19] dark:text-[#ffb3a8]">
          {error}
        </p>
      )}
      {already ? (
        <>
          <p className="text-sm text-stone-600 dark:text-zinc-300">You are already in this household.</p>
          <Link href="/settings#household" className={link}>
            Open household settings
          </Link>
        </>
      ) : mine ? (
        <>
          <p className="text-sm text-stone-600 dark:text-zinc-300">
            You are in {mine.name}. Leave it first to join another household.
          </p>
          <Link href="/settings#household" className={link}>
            Open household settings
          </Link>
        </>
      ) : (
        <div className="flex items-center gap-4">
          <button type="button" className={primary} disabled={pending} onClick={join}>
            {pending ? "Joining…" : `Join ${preview.household_name}`}
          </button>
          <Link href="/" className="text-sm text-stone-500 hover:underline">
            Not now
          </Link>
        </div>
      )}
    </section>
  );
}
