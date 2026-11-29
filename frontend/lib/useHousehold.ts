"use client";

import { useEffect, useState } from "react";
import { type Household, householdsApi } from "@/lib/households";

// The user's household, loaded once per page load and shared by every component that asks.
let cached: Promise<Household | null> | null = null;

/** Forget the cached household (after joining, leaving or changing it). */
export function resetHouseholdCache() {
  cached = null;
}

/** The user's household, or null (none, not loaded yet, or it could not be loaded). */
export function useHousehold(): Household | null {
  const [household, setHousehold] = useState<Household | null>(null);
  useEffect(() => {
    let current = true;
    cached ??= householdsApi.mine().catch(() => {
      cached = null; // try again next time
      return null;
    });
    cached.then((h) => current && setHousehold(h));
    return () => {
      current = false;
    };
  }, []);
  return household;
}
