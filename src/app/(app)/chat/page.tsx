import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { openGroupChat } from "./actions";

type Channel = {
  id: string | null;
  kind: "group" | "direct";
  title: string;
  subtitle: string | null;
  last_body: string | null;
  last_at: string | null;
  unread: number;
  group_id: string | null;
};

export default async function ChatListPage({ searchParams }: PageProps<"/chat">) {
  const { msg } = await searchParams;
  const t = await getTranslations("chat");
  const format = await getFormatter();
  const { supabase } = await requireUser();
  const { data } = await supabase.rpc("my_channels");
  const channels = (data ?? []) as Channel[];

  const row = (c: Channel) => (
    <div className="flex flex-col gap-0.5">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold">
          {c.kind === "group" ? "👥 " : "💬 "}
          {c.title}
        </span>
        {c.unread > 0 && <span className="rounded-full bg-brand px-2 text-xs font-bold text-white">{c.unread}</span>}
      </div>
      <div className="text-sm text-slate-600">
        {[c.subtitle, c.last_at ? format.relativeTime(new Date(c.last_at)) : null].filter(Boolean).join(" · ")}
      </div>
      {c.last_body && <div className="line-clamp-1 text-sm text-slate-500">{c.last_body}</div>}
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-bold">{t("title")}</h1>
        <p className="text-sm text-slate-600">{t("intro")}</p>
      </div>
      <Flash msg={msg} />
      {!channels.length && <p className="card text-slate-600">{t("empty")}</p>}
      <ul className="flex flex-col gap-2">
        {channels.map((c, i) => (
          <li key={c.id ?? `new-${i}`}>
            {c.id ? (
              <Link href={`/chat/${c.id}`} className="card block hover:border-brand">
                {row(c)}
              </Link>
            ) : (
              <form action={openGroupChat}>
                <input type="hidden" name="group_id" value={c.group_id ?? ""} />
                <button className="card block w-full text-left hover:border-brand">{row(c)}</button>
              </form>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
