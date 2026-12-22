"use client";

import { useEffect } from "react";
import { followSystem } from "@/lib/theme";

/** Keeps "System" appearance in step when the system switches between light and dark. */
export function ThemeWatcher() {
  useEffect(() => followSystem(), []);
  return null;
}
