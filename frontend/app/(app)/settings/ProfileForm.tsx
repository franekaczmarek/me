"use client";

import { useEffect, useState } from "react";
import { Button, Field, Message } from "@/components/ui";
import { profileApi, type Profile } from "@/lib/profile";

/** Display name and birth date (the timeline opens on the user's life span). */
export function ProfileForm() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let current = true; // ignore a late answer for an old render
    profileApi
      .get()
      .then((data) => current && setProfile(data))
      .catch((e: Error) => current && setError(`Could not load the profile: ${e.message}`));
    return () => {
      current = false;
    };
  }, []);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setError(null);
    setInfo(null);
    setPending(true);
    try {
      setProfile(
        await profileApi.update({
          display_name: String(form.get("display_name")).trim() || null,
          birth_date: String(form.get("birth_date")) || null,
        }),
      );
      setInfo("Profile saved.");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4 rounded-2xl border border-[#e6e6ea] bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900">
      <h2 className="text-[17px] font-semibold text-stone-900 dark:text-zinc-100">Profile</h2>
      {error && <Message kind="error">{error}</Message>}
      {info && <Message kind="info">{info}</Message>}
      {profile && (
        <>
          <Field label="Display name" name="display_name" defaultValue={profile.display_name ?? ""} maxLength={100} />
          <Field
            label="Birth date"
            name="birth_date"
            type="date"
            defaultValue={profile.birth_date ?? ""}
            max={new Date().toISOString().slice(0, 10)}
          />
          <Button type="submit" disabled={pending} className="self-start">
            {pending ? "Saving…" : "Save profile"}
          </Button>
        </>
      )}
    </form>
  );
}
