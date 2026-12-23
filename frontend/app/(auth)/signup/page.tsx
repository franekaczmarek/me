"use client";

import Link from "next/link";
import { useState } from "react";
import { nextPath, useSearch } from "@/components/AuthProvider";
import { Button, Field, Message } from "@/components/ui";
import { supabase } from "@/lib/supabase";

export default function SignupPage() {
  const [error, setError] = useState<string | null>(null);
  const search = useSearch(); // keeps ?next=… when switching between login and signup
  const [info, setInfo] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const password = String(form.get("password"));
    if (password !== String(form.get("confirm"))) {
      setError("Passwords do not match.");
      return;
    }
    setPending(true);
    setError(null);
    const { data, error } = await supabase.auth.signUp({
      email: String(form.get("email")),
      password,
      options: { emailRedirectTo: `${window.location.origin}${nextPath(window.location.search)}` },
    });
    setPending(false);
    if (error) return setError(error.message);
    // With email confirmation on, there is no session yet.
    if (!data.session) setInfo("Check your email to confirm your account, then log in.");
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <h1 className="text-[17px] font-semibold">Create account</h1>
      {error && <Message kind="error">{error}</Message>}
      {info && <Message kind="info">{info}</Message>}
      <Field label="Email" name="email" type="email" autoComplete="email" required />
      <Field label="Password" name="password" type="password" autoComplete="new-password" minLength={8} required />
      <Field label="Confirm password" name="confirm" type="password" autoComplete="new-password" minLength={8} required />
      <Button type="submit" disabled={pending}>
        {pending ? "Creating account…" : "Sign up"}
      </Button>
      <p className="text-center text-sm text-[#6e6e73] dark:text-zinc-400">
        Already have an account?{" "}
        <Link href={`/login${search}`} className="font-medium text-[#d9472f] hover:underline dark:text-[#ff8a7a]">
          Log in
        </Link>
      </p>
    </form>
  );
}
