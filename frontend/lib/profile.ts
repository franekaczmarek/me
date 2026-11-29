// The user's profile (shared by all apps).
import { api } from "@/lib/api";

export type Profile = {
  display_name: string | null;
  birth_date: string | null;
};

export const profileApi = {
  get: () => api<Profile>("/profile"),
  update: (input: Partial<Profile>) =>
    api<Profile>("/profile", { method: "PATCH", body: JSON.stringify(input) }),
};
