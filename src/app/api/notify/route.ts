import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createTranslator } from "next-intl";
import nodemailer from "nodemailer";
import { sendNotification, setVapidDetails } from "web-push";
import { supabaseEnv } from "@/lib/env";
import { isLocale } from "@/i18n/config";
import { loadMessages } from "@/i18n/messages";
import { noteTarget, noteText } from "@/lib/notification-text";

// Delivers notifications by push and e-mail. Called by the database (pg_net) right after a
// notification is made, with a secret only the database knows. No login: the secret is the key.

type Context = {
  id: string;
  kind: string;
  payload: Record<string, string | number | null>;
  email: string | null;
  name: string | null;
  locale: string;
  want_push: boolean;
  want_email: boolean;
  subscriptions: { endpoint: string; keys: { p256dh: string; auth: string } }[];
  site_url: string | null;
  smtp: { host: string; port: number; user: string | null; from: string | null; password: string | null } | null;
  vapid: { public: string; private: string | null } | null;
};

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const secret = request.headers.get("x-dispatch-secret");
  if (!secret) return new Response(null, { status: 401 });
  const { url, key } = supabaseEnv();
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

  let body: { id?: unknown } = {};
  try {
    body = await request.json();
  } catch {
    // empty body: only the sweep below
  }
  const ids = new Set<string>();
  if (typeof body.id === "string") ids.add(body.id);
  // Pick up what was missed earlier (the app was asleep or down).
  const { data: pending, error } = await db.rpc("dispatch_pending", { p_secret: secret });
  if (error) return new Response(null, { status: error.code === "42501" ? 401 : 500 });
  for (const id of (pending ?? []) as string[]) ids.add(id);

  let sent = 0;
  for (const id of ids) {
    try {
      sent += await deliver(db, secret, id);
    } catch (e) {
      console.error("notify", id, e);
    }
  }
  return Response.json({ handled: ids.size, sent });
}

async function deliver(db: SupabaseClient, secret: string, id: string) {
  const { data } = await db.rpc("dispatch_context", { p_secret: secret, p_notification: id });
  const ctx = data as Context | null;
  if (!ctx) return 0;

  const locale = isLocale(ctx.locale) ? ctx.locale : "nl";
  const messages = (await loadMessages(locale)) as unknown as typeof import("../../../../messages/nl.json");
  const t = createTranslator({ locale, messages, namespace: "notifications" });
  const date = (v: unknown) =>
    v ? new Intl.DateTimeFormat(locale === "en" ? "en-GB" : `${locale}-BE`, { dateStyle: "medium" }).format(new Date(String(v))) : "";
  const text = noteText((k, v) => t(k as never, v as never), date, ctx);
  const site = (ctx.site_url ?? "").replace(/\/$/, "");
  const link = site + noteTarget(ctx);
  const title = t("pushTitle");
  const channels: string[] = [];

  if (ctx.want_push && ctx.vapid?.private && ctx.subscriptions.length) {
    setVapidDetails(site.startsWith("https://") ? site : `mailto:${ctx.smtp?.from ?? "noreply@example.com"}`, ctx.vapid.public, ctx.vapid.private);
    const payload = JSON.stringify({ title, body: text, url: noteTarget(ctx), tag: ctx.kind === "chat_message" ? `chat-${ctx.payload.channel_id}` : ctx.id });
    let ok = false;
    for (const sub of ctx.subscriptions) {
      try {
        await sendNotification(sub, payload, { TTL: 60 * 60 * 24 });
        ok = true;
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) await db.rpc("drop_push_subscription", { p_secret: secret, p_endpoint: sub.endpoint });
      }
    }
    if (ok) channels.push("push");
  }

  if (ctx.want_email && ctx.email && ctx.smtp?.host && ctx.smtp.password) {
    const mailer = nodemailer.createTransport({
      host: ctx.smtp.host,
      port: ctx.smtp.port || 465,
      secure: (ctx.smtp.port || 465) === 465,
      auth: { user: ctx.smtp.user ?? ctx.smtp.from ?? "", pass: ctx.smtp.password },
    });
    try {
      const greeting = t("emailGreeting", { name: ctx.name?.trim() || "" }).replace(/\s+,/, ",");
      await mailer.sendMail({
        from: ctx.smtp.from ? `Trainersapp <${ctx.smtp.from}>` : ctx.smtp.user ?? undefined,
        to: ctx.email,
        subject: `${title}: ${text.length > 70 ? `${text.slice(0, 67)}...` : text}`,
        text: `${greeting}\n\n${text}\n\n${t("emailOpen")}: ${link}\n\n--\n${t("emailFooter", { url: `${site}/more#notifications` })}`,
      });
      channels.push("email");
    } catch (e) {
      console.error("notify mail", e);
      channels.push("email_failed");
    }
  }

  await db.rpc("mark_dispatched", { p_secret: secret, p_notification: id, p_channels: channels });
  return channels.length ? 1 : 0;
}
