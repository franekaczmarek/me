// Households (shared by all apps): the people a user shares data with. At most one per user.
import { api } from "@/lib/api";

export type Role = "owner" | "member";

export type Member = {
  user_id: string;
  role: Role;
  color: string;
  joined_at: string;
  name: string;
  email: string | null;
  is_me: boolean;
};

export type Invite = { code: string; created_at: string; expires_at: string };

export type Household = {
  id: string;
  name: string;
  my_role: Role;
  members: Member[];
  invites: Invite[];
};

export type InvitePreview = {
  household_id: string;
  household_name: string;
  invited_by: string | null;
  member_count: number;
  expires_at: string;
};

const json = (method: string, body?: unknown): RequestInit => ({
  method,
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

export const householdsApi = {
  mine: () => api<Household | null>("/households/me"),
  create: (name: string) => api<Household>("/households", json("POST", { name })),
  rename: (name: string) => api<Household>("/households/me", json("PATCH", { name })),
  setColor: (color: string) => api<Household>("/households/me/color", json("PATCH", { color })),
  invite: () => api<Invite>("/households/me/invites", json("POST")),
  revokeInvite: (code: string) => api<void>(`/households/me/invites/${encodeURIComponent(code)}`, json("DELETE")),
  preview: (code: string) => api<InvitePreview>(`/households/invites/${encodeURIComponent(code)}`),
  join: (code: string) => api<Household>("/households/join", json("POST", { code })),
  leave: () => api<void>("/households/me/leave", json("POST")),
  removeMember: (userId: string) => api<void>(`/households/me/members/${userId}`, json("DELETE")),
};

/** The link someone opens to join. */
export const inviteLink = (code: string, origin = window.location.origin) => `${origin}/join/${code}`;
