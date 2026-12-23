"use server";

import { getTranslations } from "next-intl/server";
import { backTo, cents, client, date, done, errMsg, int, str, uuid, uuidOrNull, uuids } from "@/lib/form-actions";
import { isOrgType } from "@/lib/club";
import { MEMBERSHIPS } from "@/lib/member-status";
import { DENOMINATIONS } from "@/lib/till";

// The club year: duties, the attest for the health insurance fund, mailings and the till. The database decides who may.

export async function saveDuty(fd: FormData) {
  const { supabase } = await client();
  const club = uuid(fd, "club_id");
  const key = { club_id: club, season: int(fd, "season"), item: str(fd, "item") };
  const { error } = str(fd, "undo") === "1"
    ? await supabase.from("club_check").delete().match(key)
    : await supabase.from("club_check").upsert({ ...key, note: str(fd, "note") || null });
  done(`/org/club/${club}/board?tab=duties`, errMsg(error) ?? "saved");
}

// --- Attest ------------------------------------------------------------------------------

export async function saveAttest(fd: FormData) {
  const { supabase } = await client();
  const club = uuid(fd, "club_id");
  const back = `/club/${club}/attest`;
  if (!str(fd, "signer_name") || !str(fd, "signature")) done(back, "missing");
  const { error } = await supabase.from("club_attest").upsert({
    club_id: club,
    signer_name: str(fd, "signer_name"),
    signer_role: str(fd, "signer_role") || null,
    place: str(fd, "place") || null,
    signature: str(fd, "signature"),
    stamp: str(fd, "stamp") || null,
    updated_at: new Date().toISOString(),
  });
  done(back, errMsg(error) ?? "saved");
}

export async function deleteAttest(fd: FormData) {
  const { supabase } = await client();
  const club = uuid(fd, "club_id");
  const { error } = await supabase.from("club_attest").delete().eq("club_id", club);
  done(`/club/${club}/attest`, errMsg(error) ?? "removed");
}

// --- Mailings ----------------------------------------------------------------------------

// Saves a mailing (new, or a draft that is being changed) and keeps it, plans it or sends it at once.
export async function saveMailing(fd: FormData) {
  const { supabase } = await client();
  const club = uuid(fd, "club_id");
  const id = uuidOrNull(fd, "id");
  const list = `/club/${club}/mailings`;
  const subject = str(fd, "subject");
  const body = str(fd, "body");
  const send = str(fd, "send");
  const day = date(fd, "send_on");
  const time = /^\d{2}:\d{2}$/.test(str(fd, "send_time")) ? str(fd, "send_time") : null;
  if (!subject || !body || (send === "plan" && (!day || !time))) done(list, "missing");

  // A saved group wins from the ticks below it.
  const saved = uuidOrNull(fd, "saved");
  let readers = {
    tag_ids: uuids(fd, "tag"),
    group_ids: uuids(fd, "group"),
    statuses: fd.getAll("status").map(String).filter((s) => (MEMBERSHIPS as readonly string[]).includes(s)),
    with_parents: fd.get("with_parents") === "on",
  };
  if (saved) {
    const { data } = await supabase.from("club_mailing_group").select("tag_ids, group_ids, statuses, with_parents").eq("id", saved).eq("club_id", club).maybeSingle();
    if (!data) done(list, "error");
    readers = data;
  } else if (str(fd, "group_name")) {
    const { error } = await supabase.from("club_mailing_group").insert({ club_id: club, name: str(fd, "group_name"), ...readers });
    if (error) done(list, errMsg(error) ?? "error");
  }

  const row = { club_id: club, subject, body, ...readers, send_at: null };
  const { data, error } = id
    ? await supabase.from("club_mailing").update(row).eq("id", id).eq("club_id", club).select("id").maybeSingle()
    : await supabase.from("club_mailing").insert(row).select("id").single();
  if (error || !data) done(list, errMsg(error) ?? "error");
  if (send === "1") {
    const { error: sendError } = await supabase.rpc("send_club_mailing", { p_mailing: data.id });
    done(list, errMsg(sendError) ?? "mailingSent");
  }
  if (send === "plan") {
    const { error: planError } = await supabase.rpc("plan_club_mailing", { p_mailing: data.id, p_at: `${day} ${time}` });
    done(list, planError?.code === "22023" ? "mailingPast" : (errMsg(planError) ?? "mailingPlanned"));
  }
  done(list, "saved");
}

export async function sendMailing(fd: FormData) {
  const { supabase } = await client();
  const { error } = await supabase.rpc("send_club_mailing", { p_mailing: uuid(fd, "id") });
  done(backTo(fd, "/club"), errMsg(error) ?? "mailingSent");
}

export async function unplanMailing(fd: FormData) {
  const { supabase } = await client();
  const { error } = await supabase.from("club_mailing").update({ send_at: null }).eq("id", uuid(fd, "id"));
  done(backTo(fd, "/club"), errMsg(error) ?? "saved");
}

export async function deleteMailing(fd: FormData) {
  const { supabase } = await client();
  const { error } = await supabase.from("club_mailing").delete().eq("id", uuid(fd, "id"));
  done(backTo(fd, "/club"), errMsg(error) ?? "removed");
}

export async function deleteMailingGroup(fd: FormData) {
  const { supabase } = await client();
  const { error } = await supabase.from("club_mailing_group").delete().eq("id", uuid(fd, "id"));
  done(backTo(fd, "/club"), errMsg(error) ?? "removed");
}

// --- The till ----------------------------------------------------------------------------

export async function saveTill(fd: FormData) {
  const { supabase } = await client();
  const type = str(fd, "org_type");
  const org = uuid(fd, "org_id");
  if (!isOrgType(type)) done("/club", "error");
  const back = `/org/${type}/${org}/till`;
  const counts = Object.fromEntries(DENOMINATIONS.map((d) => [d, int(fd, `n_${d}`)]).filter(([, n]) => n));
  const opening = cents(fd, "opening");
  const left = str(fd, "left") ? cents(fd, "left") : null;
  const day = date(fd, "count_date");
  if (!day || !Number.isFinite(opening) || (left != null && !Number.isFinite(left)) || !Object.keys(counts).length) done(back, "missing");
  const t = await getTranslations("clubYear");
  const { error } = await supabase.rpc("add_till_count", {
    p_type: type, p_org: org, p_date: day, p_counts: counts, p_opening: opening, p_left: left,
    p_description: [t("tillEntry"), str(fd, "note")].filter(Boolean).join(": ").slice(0, 300),
    p_note: str(fd, "note") || null, p_category: uuidOrNull(fd, "category_id"), p_event: uuidOrNull(fd, "volunteer_event_id"),
  });
  done(back, errMsg(error) ?? "tillBooked");
}

// The entry in the journal goes with it (and the other way round).
export async function deleteTill(fd: FormData) {
  const { supabase } = await client();
  const back = backTo(fd, "/club");
  const { data } = await supabase.from("till_count").select("entry_id").eq("id", uuid(fd, "id")).maybeSingle();
  const { error } = data?.entry_id
    ? await supabase.from("fin_entry").delete().eq("id", data.entry_id)
    : await supabase.from("till_count").delete().eq("id", uuid(fd, "id"));
  done(back, errMsg(error) ?? "removed");
}
