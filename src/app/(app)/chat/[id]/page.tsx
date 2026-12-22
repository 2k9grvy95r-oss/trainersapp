import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { ChatPoll, NewPoll, type Poll } from "@/components/chat-poll";
import { Flash } from "@/components/flash";
import { LiveChatRefresh } from "@/components/live-chat-refresh";
import { supabaseEnv } from "@/lib/env";
import { sendMessage } from "../actions";

type Message = { id: string; body: string; created_at: string; author_id: string | null; poll_id: string | null; author: { full_name: string | null } | null };

export default async function ChatPage({ params, searchParams }: PageProps<"/chat/[id]">) {
  const { id } = await params;
  const { msg } = await searchParams;
  const t = await getTranslations("chat");
  const format = await getFormatter();
  const { supabase, user } = await requireUser();

  const { data: channel } = await supabase
    .from("chat_channel")
    .select("id, kind, staff_id, player_id, training_group(name), player(first_name, last_name, birth_date), staff:profile!chat_channel_staff_id_fkey(full_name:display_name)")
    .eq("id", id)
    .maybeSingle();
  if (!channel) notFound();
  const group = channel.training_group as unknown as { name: string } | null;
  const player = channel.player as unknown as { first_name: string; last_name: string } | null;
  const staff = channel.staff as unknown as { full_name: string | null } | null;
  const title =
    channel.kind === "group"
      ? group?.name
      : channel.staff_id === user!.id
        ? `${player?.first_name} ${player?.last_name}`
        : `${staff?.full_name ?? ""} · ${player?.first_name}`;

  const [{ data: messages }, { data: minor }] = await Promise.all([
    supabase
      .from("chat_message")
      .select("id, body, created_at, author_id, poll_id, author:profile!chat_message_author_id_fkey(full_name:display_name)")
      .eq("channel_id", id)
      .order("created_at", { ascending: false })
      .limit(200),
    channel.kind === "direct" ? supabase.rpc("is_minor", { p_player: channel.player_id }) : Promise.resolve({ data: false }),
  ]);
  const { data: pollData } = await supabase.rpc("chat_polls", { p_channel: id });
  const polls = new Map(((pollData ?? []) as Poll[]).map((p) => [p.id, p]));
  const list = ((messages ?? []) as unknown as Message[]).reverse();
  await supabase.from("chat_read").upsert({ channel_id: id, user_id: user!.id, last_read_at: new Date().toISOString() });

  return (
    <div className="flex flex-col gap-3">
      <LiveChatRefresh url={supabaseEnv().url} anonKey={supabaseEnv().key} channelId={id} />
      <div>
        <Link href="/chat" className="text-sm text-brand hover:underline">
          ← {t("title")}
        </Link>
        <h1 className="text-xl font-bold">{title}</h1>
        <p className="text-xs text-slate-500">{channel.kind === "group" ? t("groupHelp") : minor ? t("minorHelp") : t("directHelp")}</p>
      </div>
      <Flash msg={msg} />
      <ul className="flex flex-col gap-2">
        {!list.length && <li className="text-sm text-slate-500">{t("noMessages")}</li>}
        {list.map((m) => {
          const own = m.author_id === user!.id;
          const poll = m.poll_id ? polls.get(m.poll_id) : undefined;
          return (
            <li key={m.id} className={`flex flex-col ${own ? "items-end" : "items-start"}`}>
              <div className={`max-w-[85%] rounded-2xl px-3 py-2 ${own && !poll ? "bg-brand text-white" : "bg-white shadow-sm"}`}>
                {!own && <div className="text-xs font-semibold opacity-70">{m.author?.full_name ?? t("removedUser")}</div>}
                {poll ? <ChatPoll poll={poll} channelId={id} /> : <div className="whitespace-pre-line break-words">{m.body}</div>}
              </div>
              <span className="mt-0.5 text-[10px] text-slate-400">
                {format.dateTime(new Date(m.created_at), { dateStyle: "short", timeStyle: "short" })}
              </span>
            </li>
          );
        })}
      </ul>
      <NewPoll channelId={id} />
      <form id="end" action={sendMessage} className="sticky bottom-20 flex gap-2 bg-slate-50 py-2 md:bottom-0">
        <input type="hidden" name="channel_id" value={id} />
        <textarea name="body" required rows={2} maxLength={4000} placeholder={t("placeholder")} aria-label={t("placeholder")} className="input flex-1" />
        <button className="btn-primary self-end">{t("send")}</button>
      </form>
    </div>
  );
}
