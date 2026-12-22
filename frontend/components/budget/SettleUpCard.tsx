"use client";

import { useCallback, useEffect, useState } from "react";
import { MemberAvatar } from "@/components/MemberAvatar";
import { budgetApi } from "@/lib/budget/api";
import { formatMoney, fromCents, toCents } from "@/lib/budget/money";
import type { Balances, Debt, Ledger, Settlement } from "@/lib/budget/types";
import { isoDay } from "@/lib/dates";
import { card, errorBox, input, primary, textButton } from "./ui";

function debtText(d: Debt, me: string | undefined, currency: string): string {
  const amount = formatMoney(d.amount, currency);
  if (d.to_user_id === me) return `${d.from_name} owes you ${amount}`;
  if (d.from_user_id === me) return `You owe ${d.to_name} ${amount}`;
  return `${d.from_name} owes ${d.to_name} ${amount}`;
}

// Shared budget → Overview: who owes whom (from what each paid personally) and recording paybacks.
export function SettleUpCard({ ledger }: { ledger: Ledger }) {
  const [balances, setBalances] = useState<Balances | null>(null);
  const [history, setHistory] = useState<Settlement[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [paying, setPaying] = useState<{ debt: Debt; amount: string } | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const load = useCallback(
    () => Promise.all([budgetApi.balances(ledger.id), budgetApi.settlements(ledger.id)]),
    [ledger.id],
  );

  useEffect(() => {
    let current = true;
    load()
      .then(([b, h]) => {
        if (!current) return;
        setBalances(b);
        setHistory(h);
      })
      .catch((e: Error) => current && setError(e.message));
    return () => {
      current = false;
    };
  }, [load]);

  async function act(action: () => Promise<unknown>) {
    setPending(true);
    setError(null);
    try {
      await action();
      const [b, h] = await load();
      setBalances(b);
      setHistory(h);
      setPaying(null);
      setConfirm(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }

  const me = balances?.people.find((p) => p.is_me)?.user_id;
  const nameOf = (id: string) => balances?.people.find((p) => p.user_id === id)?.name ?? "Someone";

  return (
    <section aria-label="Settle up" className={`${card} p-5`}>
      <h2 className="mb-2 text-[17px] font-semibold text-stone-900 dark:text-zinc-100">Settle up</h2>
      {error && <p className={errorBox}>{error}</p>}
      {!balances && !error && <p className="text-sm text-[#6e6e73]">Loading…</p>}
      {balances && (
        <div className="flex flex-col gap-3">
          {balances.debts.length === 0 ? (
            <p className="text-sm text-stone-600 dark:text-zinc-300">All square 🎉</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {balances.debts.map((d) => (
                <li key={`${d.from_user_id}-${d.to_user_id}`} className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm font-medium text-stone-800 dark:text-zinc-100">{debtText(d, me, ledger.currency)}</span>
                    {!paying && (
                      <button type="button" className={`${textButton} shrink-0 whitespace-nowrap`} onClick={() => setPaying({ debt: d, amount: d.amount.replace(".", ",") })}>
                        Record payment
                      </button>
                    )}
                  </div>
                  {paying?.debt === d && (
                    <form
                      className="flex flex-wrap items-center gap-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const cents = toCents(paying.amount);
                        if (cents === null || cents <= 0) return setError("Enter the amount paid back.");
                        act(() =>
                          budgetApi.settle(ledger.id, {
                            from_user_id: d.from_user_id,
                            to_user_id: d.to_user_id,
                            amount: fromCents(cents),
                            date: isoDay(new Date()),
                          }),
                        );
                      }}
                    >
                      <span className="w-28">
                        <input
                          aria-label="Amount paid back"
                          className={`${input} tabular-nums`}
                          inputMode="decimal"
                          value={paying.amount}
                          onChange={(e) => setPaying({ ...paying, amount: e.target.value })}
                        />
                      </span>
                      <button type="submit" className={primary} disabled={pending}>
                        {pending ? "Saving…" : "Paid back"}
                      </button>
                      <button type="button" className={textButton} onClick={() => setPaying(null)}>
                        Cancel
                      </button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          )}
          <ul aria-label="Who put in what" className="flex flex-col gap-2.5 border-t border-stone-100 pt-3 dark:border-zinc-800">
            {balances.people.map((p) => (
              <li key={p.user_id} aria-label={p.is_me ? "You" : p.name} className="flex items-start gap-2">
                <MemberAvatar member={p} size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="flex items-baseline justify-between gap-2 text-sm">
                    <span className="truncate font-medium text-stone-800 dark:text-zinc-100">{p.is_me ? "You" : p.name}</span>
                    <span
                      title="Balance: deposited + paid − share"
                      className={`shrink-0 font-semibold tabular-nums ${p.net.startsWith("-") ? "text-[#c2412f] dark:text-[#ffb3a8]" : "text-stone-800 dark:text-zinc-100"}`}
                    >
                      {formatMoney(p.net, ledger.currency, { sign: true })}
                    </span>
                  </p>
                  <p className="text-xs text-[#6e6e73] tabular-nums dark:text-zinc-400">
                    Deposited {formatMoney(p.deposited, ledger.currency)} · Paid {formatMoney(p.paid, ledger.currency)} · Share{" "}
                    {formatMoney(p.share, ledger.currency)}
                  </p>
                </div>
              </li>
            ))}
          </ul>
          {balances.unspent_deposits !== "0.00" && (
            <p className="text-xs text-[#6e6e73] dark:text-zinc-400">
              Deposits not spent yet: {formatMoney(balances.unspent_deposits, ledger.currency)} (it belongs to whoever is ahead)
            </p>
          )}
          {history.length > 0 && (
            <details className="text-xs text-[#6e6e73] dark:text-zinc-400">
              <summary className="cursor-pointer">Paybacks ({history.length})</summary>
              <ul className="mt-2 flex flex-col gap-1.5">
                {history.map((s) => (
                  <li key={s.id} className="flex items-center justify-between gap-2">
                    <span>
                      {s.date}: {nameOf(s.from_user_id)} → {nameOf(s.to_user_id)} {formatMoney(s.amount, ledger.currency)}
                    </span>
                    {confirm === s.id ? (
                      <span className="flex gap-2">
                        <button type="button" className="font-semibold text-[#e0475e]" disabled={pending} onClick={() => act(() => budgetApi.deleteSettlement(s.id))}>
                          Delete
                        </button>
                        <button type="button" className={textButton} onClick={() => setConfirm(null)}>
                          Keep
                        </button>
                      </span>
                    ) : (
                      <button type="button" className={textButton} onClick={() => setConfirm(s.id)}>
                        Delete…
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          )}
          <p className="text-xs text-[#6e6e73] dark:text-zinc-400">
            Balance = deposited + paid personally − their share. Spending from the joint account is split; whoever is behind tops up or pays back.
          </p>
        </div>
      )}
    </section>
  );
}
