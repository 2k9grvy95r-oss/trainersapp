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

  let body: { id?: unknown; guest_mail?: unknown } = {};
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
  // Mails to people without an account (volunteer links, order confirmations).
  const mails = new Set<string>();
  if (typeof body.guest_mail === "string") mails.add(body.guest_mail);
  const { data: pendingMails } = await db.rpc("pending_guest_mails", { p_secret: secret });
  for (const id of (pendingMails ?? []) as string[]) mails.add(id);
  let mailed = 0;
  for (const id of mails) {
    try {
      mailed += await deliverGuestMail(db, secret, id);
    } catch (e) {
      console.error("guest mail", id, e);
    }
  }
  // Live page: phones that follow favourite tournament players (no login).
  let pushed = 0;
  try {
    pushed = await deliverTournamentPushes(db, secret);
  } catch (e) {
    console.error("tournament push", e);
  }
  return Response.json({ handled: ids.size, sent, mailed, pushed });
}

type GuestMail = {
  id: string;
  to: string;
  subject: string;
  body: string;
  smtp: { host: string; port: number | null; user: string | null; from: string | null; password: string | null } | null;
};

async function deliverGuestMail(db: SupabaseClient, secret: string, id: string) {
  const { data } = await db.rpc("dispatch_guest_mail", { p_secret: secret, p_mail: id });
  const m = data as GuestMail | null;
  // No SMTP yet: leave the mail waiting, a later sweep sends it.
  if (!m || !m.smtp?.host || !m.smtp.password) return 0;
  const mailer = nodemailer.createTransport({
    host: m.smtp.host,
    port: m.smtp.port || 465,
    secure: (m.smtp.port || 465) === 465,
    auth: { user: m.smtp.user ?? m.smtp.from ?? "", pass: m.smtp.password },
  });
  let ok = true;
  try {
    await mailer.sendMail({
      from: m.smtp.from ? `Tafeltennis App <${m.smtp.from}>` : m.smtp.user ?? undefined,
      to: m.to,
      subject: m.subject,
      text: m.body,
    });
  } catch (e) {
    console.error("guest mail send", e);
    ok = false;
  }
  await db.rpc("mark_guest_mail", { p_secret: secret, p_mail: id, p_ok: ok });
  return ok ? 1 : 0;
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
        from: ctx.smtp.from ? `Tafeltennis App <${ctx.smtp.from}>` : ctx.smtp.user ?? undefined,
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

type TournamentPush = {
  site_url: string | null;
  vapid: { public: string | null; private: string | null };
  items: { id: string; kind: "call" | "result"; locale: string; endpoint: string; keys: { p256dh: string; auth: string };
    payload: { token: string; series: string; number: number; table: number | null; walkover: number; player1: string | null;
      player2: string | null; winner: string | null; sets: [number, number][] } }[];
};

async function deliverTournamentPushes(db: SupabaseClient, secret: string) {
  const { data, error } = await db.rpc("tournament_push_pending", { p_secret: secret });
  const q = data as TournamentPush | null;
  if (error || !q || !q.items.length) return 0;
  const site = (q.site_url ?? "").replace(/\/$/, "");
  const ids: string[] = [];
  const gone = new Set<string>();
  if (!q.vapid.public || !q.vapid.private) {
    await db.rpc("tournament_push_done", { p_secret: secret, p_ids: q.items.map((x) => x.id), p_gone: [] });
    return 0;
  }
  setVapidDetails(site.startsWith("https://") ? site : "mailto:noreply@example.com", q.vapid.public, q.vapid.private);
  const translators = new Map<string, ReturnType<typeof createTranslator>>();
  let sent = 0;
  for (const it of q.items) {
    ids.push(it.id);
    if (gone.has(it.endpoint)) continue;
    const locale = isLocale(it.locale) ? it.locale : "nl";
    if (!translators.has(locale)) {
      const messages = (await loadMessages(locale)) as unknown as typeof import("../../../../messages/nl.json");
      translators.set(locale, createTranslator({ locale, messages, namespace: "tournaments.favorites" }) as never);
    }
    const t = translators.get(locale)! as unknown as (k: string, v?: Record<string, string | number>) => string;
    const p = it.payload;
    const players = `${p.player1 ?? "…"} – ${p.player2 ?? "…"}`;
    const won = (p.sets ?? []).reduce((a, [x, y]) => [a[0] + (x > y ? 1 : 0), a[1] + (y > x ? 1 : 0)], [0, 0]);
    const body = it.kind === "call"
      ? t("pushCall", { table: p.table ?? 0, players, series: p.series, number: p.number })
      : p.walkover === 1
        ? t("pushWalkover", { winner: p.winner ?? "…", players, series: p.series })
        : t("pushResult", { players, score: `${won[0]}-${won[1]}`, series: p.series });
    const payload = JSON.stringify({ title: t("pushTitle"), body, url: `/t/${p.token}`, tag: `t-${p.token}-${p.number}-${it.kind}` });
    try {
      await sendNotification({ endpoint: it.endpoint, keys: it.keys }, payload, { TTL: 60 * 30 });
      sent++;
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) gone.add(it.endpoint);
    }
  }
  await db.rpc("tournament_push_done", { p_secret: secret, p_ids: ids, p_gone: [...gone] });
  return sent;
}
