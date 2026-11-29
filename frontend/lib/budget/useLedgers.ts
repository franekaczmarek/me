"use client";

import { useCallback, useEffect, useState } from "react";
import { budgetApi } from "./api";
import type { Ledger } from "./types";

const KEY = "budget.ledger";

function remembered(): string | null {
  try {
    return window.localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/** The user's budgets and the one they're looking at (remembered per browser; first = own budget). */
export function useLedgers() {
  const [ledgers, setLedgers] = useState<Ledger[] | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    budgetApi
      .ledgers()
      .then((list) => {
        if (!current) return;
        setLedgers(list);
        setError(null);
        setChosen((id) => id ?? remembered());
      })
      .catch((e: Error) => current && setError(e.message));
    return () => {
      current = false;
    };
  }, [attempt]);

  const select = useCallback((id: string) => {
    setChosen(id);
    try {
      window.localStorage.setItem(KEY, id);
    } catch {
      // private mode: the choice just isn't remembered
    }
  }, []);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  const ledger = ledgers?.find((l) => l.id === chosen) ?? ledgers?.[0] ?? null;
  return { ledgers, ledger, select, reload, error };
}
