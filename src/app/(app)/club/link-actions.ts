"use server";

import { backTo, client, done, errMsg, str, uuid } from "@/lib/form-actions";

export type KeyState = { key?: string; error?: boolean };

// The key is only in this answer: the database keeps its hash.
export async function createLinkKey(_: KeyState, fd: FormData): Promise<KeyState> {
  const { supabase } = await client();
  const { data, error } = await supabase.rpc("club_link_create", { p_club: uuid(fd, "club_id"), p_label: str(fd, "label").slice(0, 80) });
  return error ? { error: true } : { key: data as string };
}

export async function revokeLinkKey(fd: FormData) {
  const { supabase } = await client();
  const { error } = await supabase.rpc("club_link_revoke", { p_link: uuid(fd, "id") });
  done(backTo(fd, "/club"), errMsg(error) ?? "removed");
}
