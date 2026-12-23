"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { Button, Field, Message } from "@/components/ui";
import { api } from "@/lib/api";
import { supabase } from "@/lib/supabase";
import { HouseholdCard } from "@/components/HouseholdCard";
import { pageEyebrow, pageTitle } from "@/components/styles";
import { ProfileForm } from "./ProfileForm";

export default function SettingsPage() {
  const { session } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [backendOk, setBackendOk] = useState<boolean | null>(null);

  // Confirms the backend accepts this user's token.
  useEffect(() => {
    api<{ id: string }>("/me")
      .then(() => setBackendOk(true))
      .catch(() => setBackendOk(false));
  }, []);

  async function onChangePassword(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formEl = e.currentTarget;
    const form = new FormData(formEl);
    const password = String(form.get("password"));
    setError(null);
    setInfo(null);
    if (password !== String(form.get("confirm"))) return setError("Passwords do not match.");
    setPending(true);
    const { error } = await supabase.auth.updateUser({ password });
    setPending(false);
    if (error) return setError(error.message);
    formEl.reset();
    setInfo("Password changed.");
  }

  return (
    <div className="flex w-full max-w-2xl flex-col gap-6 px-4 py-5 md:px-10 md:py-9">
      <header>
        <p className={pageEyebrow}>Me</p>
        <h1 className={pageTitle}>Settings</h1>
      </header>

      <section className="flex flex-col gap-1 rounded-2xl bg-[#f4f4f6] p-6 dark:bg-zinc-900">
        <h2 className="text-[17px] font-semibold text-stone-900 dark:text-zinc-100">Account</h2>
        <p className="text-sm text-stone-700 dark:text-zinc-300">{session?.user.email}</p>
        <p className="text-xs text-[#6e6e73] dark:text-zinc-400">
          Backend:{" "}
          {backendOk === null ? "checking…" : backendOk ? "connected" : "not reachable (is it running?)"}
        </p>
      </section>

      <ProfileForm />

      <HouseholdCard />

      <form onSubmit={onChangePassword} className="flex flex-col gap-4 rounded-2xl border border-[#e6e6ea] bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900">
        <h2 className="text-[17px] font-semibold text-stone-900 dark:text-zinc-100">Change password</h2>
        {error && <Message kind="error">{error}</Message>}
        {info && <Message kind="info">{info}</Message>}
        <Field label="New password" name="password" type="password" autoComplete="new-password" minLength={8} required />
        <Field label="Confirm new password" name="confirm" type="password" autoComplete="new-password" minLength={8} required />
        <Button type="submit" disabled={pending} className="self-start">
          {pending ? "Saving…" : "Change password"}
        </Button>
      </form>
    </div>
  );
}
