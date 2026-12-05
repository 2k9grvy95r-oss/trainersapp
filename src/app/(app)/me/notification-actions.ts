"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { PREF_KINDS } from "@/lib/notification-text";

export async function savePushSubscription(sub: { endpoint: string; p256dh: string; auth: string; userAgent?: string }) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("save_push_subscription", {
    p_endpoint: sub.endpoint,
    p_p256dh: sub.p256dh,
    p_auth: sub.auth,
    p_user_agent: sub.userAgent ?? null,
  });
  return !error;
}

export async function removePushSubscription(endpoint: string) {
  const supabase = await createClient();
  await supabase.from("push_subscription").delete().eq("endpoint", endpoint);
  return true;
}

export async function saveNotificationPrefs(formData: FormData) {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/login");
  const rows = PREF_KINDS.map((kind) => ({
    user_id: data.user!.id,
    kind,
    push: formData.get(`push_${kind}`) === "on",
    email: formData.get(`email_${kind}`) === "on",
  }));
  const { error } = await supabase.from("notification_pref").upsert(rows, { onConflict: "user_id,kind" });
  revalidatePath("/me");
  redirect(`/me?tab=notifications&msg=${error ? "error" : "saved"}`);
}

export async function sendTestNotification() {
  const supabase = await createClient();
  const { error } = await supabase.rpc("send_test_notification");
  redirect(`/me?tab=notifications&msg=${error ? (error.code === "54000" ? "tooMany" : "error") : "testSent"}`);
}
