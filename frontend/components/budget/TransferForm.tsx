"use client";

import { useState } from "react";
import { fromCents, toCents } from "@/lib/budget/money";
import type { Account, Ledger, TransferInput } from "@/lib/budget/types";
import { errorBox, input, label, primary, textButton } from "./ui";

type Props = {
  ledger: Ledger;
  accounts: Account[];
  /** Editing: the transfer's current values. */
  transfer?: TransferInput;
  defaultDate: string;
  onSave: (input: TransferInput) => Promise<void>;
  onCancel: () => void;
  onDelete?: () => Promise<void>;
};

// Money moved between two of the budget's accounts (neither spending nor income).
export function TransferForm({ ledger, accounts, transfer, defaultDate, onSave, onCancel, onDelete }: Props) {
  const open = accounts.filter((a) => !a.archived || a.id === transfer?.from_account_id || a.id === transfer?.to_account_id);
  const [from, setFrom] = useState(transfer?.from_account_id ?? open[0]?.id ?? "");
  const [to, setTo] = useState(transfer?.to_account_id ?? open[1]?.id ?? "");
  const [amount, setAmount] = useState(transfer ? transfer.amount.replace(".", ",") : "");
  const [date, setDate] = useState(transfer?.date ?? defaultDate);
  const [description, setDescription] = useState(transfer?.description ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  async function run(action: () => Promise<void>) {
    setError(null);
    setPending(true);
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
      setPending(false);
    }
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const cents = toCents(amount);
    if (cents === null || cents <= 0) return setError("Enter an amount, e.g. 500.");
    if (!from || !to || from === to) return setError("Choose two different accounts.");
    run(() => onSave({ from_account_id: from, to_account_id: to, amount: fromCents(cents), date, description: description.trim() }));
  }

  if (open.length < 2) {
    return <p className="text-sm text-stone-500">Add a second account (e.g. savings) to move money between accounts.</p>;
  }
  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3">
      {error && <p className={errorBox}>{error}</p>}
      <div className="grid grid-cols-2 gap-3">
        {(
          [
            ["From", from, setFrom],
            ["To", to, setTo],
          ] as const
        ).map(([name, value, set]) => (
          <label key={name} className={label}>
            {name}
            <select className={input} value={value} onChange={(e) => set(e.target.value)}>
              {open.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className={label}>
          Amount ({ledger.currency})
          <input className={`${input} text-base font-semibold tabular-nums`} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0,00" />
        </label>
        <label className={label}>
          Date
          <input className={input} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
      </div>
      <label className={label}>
        Description
        <input className={input} value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. Monthly saving" />
      </label>
      <div className="flex flex-wrap items-center gap-3 pt-1">
        <button type="submit" className={primary} disabled={pending}>
          {pending ? "Saving…" : transfer ? "Save changes" : "Move money"}
        </button>
        <button type="button" className="text-sm text-stone-500 hover:underline" onClick={onCancel}>
          Cancel
        </button>
        {onDelete &&
          (confirmDelete ? (
            <span className="ml-auto flex items-center gap-2 text-xs">
              <span className="text-stone-500">Delete both sides?</span>
              <button type="button" className="font-semibold text-[#e0475e]" disabled={pending} onClick={() => run(onDelete)}>
                Delete
              </button>
            </span>
          ) : (
            <button type="button" className={`${textButton} ml-auto`} onClick={() => setConfirmDelete(true)}>
              Delete…
            </button>
          ))}
      </div>
    </form>
  );
}
