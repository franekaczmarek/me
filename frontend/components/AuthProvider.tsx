"use client";

import type { Session } from "@supabase/supabase-js";
import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState, useSyncExternalStore } from "react";
import { supabase } from "@/lib/supabase";

type AuthState = { session: Session | null; loading: boolean };

const AuthContext = createContext<AuthState>({ session: null, loading: true });

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<AuthState>({ session: null, loading: true });

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setState({ session: data.session, loading: false }));
    const { data } = supabase.auth.onAuthStateChange((_event, session) =>
      setState({ session, loading: false }),
    );
    return () => data.subscription.unsubscribe();
  }, []);

  return <AuthContext value={state}>{children}</AuthContext>;
}

export function useAuth() {
  return useContext(AuthContext);
}

/** Where to go after logging in: the `next` page from the URL when it is a page of this app, else home. */
export function nextPath(search: string): string {
  const next = new URLSearchParams(search).get("next");
  return next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : "/";
}

const noSubscription = () => () => {};

/** The page's query string ("?next=…"), empty while rendering on the server. */
export function useSearch(): string {
  return useSyncExternalStore(noSubscription, () => window.location.search, () => "");
}

// Renders children only for logged-in users; otherwise redirects.
// requireAuth=false does the opposite (for login/signup pages).
export function AuthGate({
  requireAuth,
  children,
}: {
  requireAuth: boolean;
  children: React.ReactNode;
}) {
  const { session, loading } = useAuth();
  const router = useRouter();
  const allowed = requireAuth ? !!session : !session;

  useEffect(() => {
    if (loading || allowed) return;
    if (requireAuth) {
      // Come back here after logging in (e.g. an invite link opened while logged out).
      // Read in the effect, not with usePathname(): that hook makes dynamic routes need <Suspense>.
      const { pathname } = window.location;
      router.replace(pathname !== "/" ? `/login?next=${encodeURIComponent(pathname)}` : "/login");
    } else {
      router.replace(nextPath(window.location.search));
    }
  }, [loading, allowed, requireAuth, router]);

  if (loading || !allowed) {
    return <div className="flex flex-1 items-center justify-center text-zinc-500">Loading…</div>;
  }
  return <>{children}</>;
}
