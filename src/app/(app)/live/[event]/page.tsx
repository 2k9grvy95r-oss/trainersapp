import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { supabaseEnv } from "@/lib/env";
import { Flash } from "@/components/flash";
import { LiveRefresh } from "@/components/live-refresh";
import { dayLabel, hhmm, teamScore } from "@/lib/live";
import { startLiveGame, toggleLiveFollow } from "../actions";

type Game = {
  id: string;
  player_id: string;
  player_name: string;
  ranking: string | null;
  opponent_name: string | null;
  table_no: number | null;
  sets: string[];
  sets_us: number;
  sets_them: number;
  cur_us: number;
  cur_them: number;
  status: "live" | "done";
  updated_at: string;
  can_enter: boolean;
};
type Info = {
  id: string;
  kind: "interclub" | "tournament";
  name: string;
  date: string;
  start_time: string | null;
  home_team: string | null;
  away_team: string | null;
  is_home: boolean | null;
  score: string | null;
  division: string | null;
  location: string | null;
  club_name: string;
  following: boolean;
  can_enter: boolean;
  can_view: boolean;
  matches: {
    id: string;
    player_name: string;
    ranking: string | null;
    opponent_name: string | null;
    opponent_ranking: string | null;
    sets: string[] | null;
    set_score: string | null;
    won: boolean | null;
  }[];
  games: Game[];
  players: { id: string; name: string; ranking: string | null; in_event: boolean }[];
  opponents: { name: string; ranking: string | null }[];
};

// One interclub or tournament live: the team score, games in progress and played,
// a button to follow it, and (for whoever is at the table) starting a game.
export default async function LiveEventPage({ params, searchParams }: PageProps<"/live/[event]">) {
  const { event: id } = await params;
  const { msg } = await searchParams;
  const t = await getTranslations("live");
  const locale = await getLocale();
  const { supabase } = await requireUser();
  const { data } = await supabase.rpc("live_event_info", { p_event: id });
  const info = data as Info | null;
  if (!info) notFound();
  const live = info.games.filter((g) => g.status === "live");
  const done = info.games.filter((g) => g.status === "done");
  // Official games (TabT or typed by the coach) win over the live ones once they are there.
  const official = info.matches.filter((m) => m.won !== null || (m.sets?.length ?? 0) > 0 || m.set_score);
  const won = official.length > 0 ? official.filter((m) => m.won).length : done.filter((g) => g.sets_us > g.sets_them).length;
  const lost = official.length > 0 ? official.length - won : done.length - won;
  // Set scores of an official game; when TabT has none, those of the live game of that player.
  const setsOf = (m: Info["matches"][number]) => {
    if ((m.sets?.length ?? 0) > 0) return m.sets!;
    const g = done.find((x) => x.player_name === m.player_name && (!m.opponent_name || !x.opponent_name || m.opponent_name.startsWith(x.opponent_name.split(" (")[0])));
    return g?.sets ?? [];
  };
  const gameScore = (m: Info["matches"][number]) => {
    if (m.set_score) return m.set_score;
    const sets = m.sets ?? [];
    const us = sets.filter((x) => Number(x.split("-")[0]) > Number(x.split("-")[1])).length;
    return sets.length ? `${us}-${sets.length - us}` : "–";
  };
  const last = info.games.reduce<string | null>((m, g) => (!m || g.updated_at > m ? g.updated_at : m), null);
  const time = (iso: string) =>
    new Intl.DateTimeFormat("nl-BE", { timeZone: "Europe/Brussels", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
  const { url, key } = supabaseEnv();

  return (
    <div className="flex flex-col gap-3">
      <LiveRefresh url={url} anonKey={key} eventId={id} />
      <Link href="/live" className="text-sm text-brand">‹ {t("title")}</Link>
      <Flash msg={msg} />
      <div className="flex flex-col gap-2 rounded-3xl bg-brand p-5 text-white">
        <div className="flex items-center justify-between gap-2 text-xs opacity-90">
          <span>{[dayLabel(info.date, locale), info.kind === "interclub" ? t("interclub") : t("tournament"), info.division].filter(Boolean).join(" · ")}</span>
          {live.length > 0 ? (
            <span className="rounded-full bg-red-600 px-2 py-0.5 font-extrabold">● LIVE</span>
          ) : info.score ? (
            <span>{t("official")}</span>
          ) : null}
        </div>
        {info.home_team && info.away_team ? (
          <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
            <span className="font-bold">{info.home_team}</span>
            <span className="text-4xl font-black tracking-tight">{info.score ?? teamScore({ is_home: info.is_home, games_won: won, games_lost: lost })}</span>
            <span className="text-right font-bold">{info.away_team}</span>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <span className="text-lg font-bold">{info.name}</span>
            <span className="text-2xl font-black">{t("wonLost", { won, lost })}</span>
          </div>
        )}
        <div className="text-xs opacity-90">
          {official.length > 0
            ? t("gamesPlayed", { n: official.length })
            : info.games.length === 0
            ? info.start_time
              ? t("startsAt", { time: hhmm(info.start_time)! })
              : t("noGames")
            : t("progress", { done: done.length, live: live.length })}
          {last ? ` · ${t("updated", { time: time(last) })}` : ""}
        </div>
      </div>

      {/* Notifications per match: after every set and every game (not per point). */}
      <form action={toggleLiveFollow} className="flex flex-col gap-1">
        <input type="hidden" name="event_id" value={id} />
        <input type="hidden" name="follow" value={info.following ? "0" : "1"} />
        <button className={info.following ? "btn-secondary w-full" : "btn-primary w-full"} aria-pressed={info.following}>
          {info.following ? t("unfollow") : t("follow")}
        </button>
        {info.following && <p className="text-center text-xs text-slate-500">{t("followHelp")}</p>}
      </form>

      {live.length > 0 && <h2 className="section-title">{t("busy")}</h2>}
      {live.map((g) => (
        <GameCard
          key={g.id}
          g={g}
          sub={[g.opponent_name ? t("vs", { name: g.opponent_name }) : null, g.table_no ? t("tableN", { n: g.table_no }) : null]
            .filter(Boolean)
            .join(" · ")}
          enter={t("enterHere")}
        />
      ))}

      {info.can_enter && (
        <details className="card">
          <summary className="cursor-pointer font-bold">{t("start")}</summary>
          <p className="mt-1 text-sm text-slate-600">{t("startHelp")}</p>
          <form action={startLiveGame} className="mt-3 flex flex-col gap-3">
            <input type="hidden" name="event_id" value={id} />
            <label className="flex flex-col gap-1">
              <span className="label">{t("player")}</span>
              <select name="player_id" required className="input" defaultValue="">
                <option value="" disabled>{t("choosePlayer")}</option>
                {info.players.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}{p.ranking ? ` (${p.ranking})` : ""}{p.in_event ? " ★" : ""}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="label">{t("opponent")}</span>
              <input name="opponent" list="live-opponents" className="input" maxLength={120} autoComplete="off" />
              <datalist id="live-opponents">
                {info.opponents.map((o) => (
                  <option key={o.name} value={o.ranking ? `${o.name} (${o.ranking})` : o.name} />
                ))}
              </datalist>
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1">
                <span className="label">{t("table")}</span>
                <input name="table_no" type="number" min={1} max={99} inputMode="numeric" className="input" />
              </label>
              <label className="flex flex-col gap-1">
                <span className="label">{t("bestOf")}</span>
                <select name="best_of" className="input" defaultValue="5">
                  <option value="3">{t("bestOfN", { n: 3 })}</option>
                  <option value="5">{t("bestOfN", { n: 5 })}</option>
                  <option value="7">{t("bestOfN", { n: 7 })}</option>
                </select>
              </label>
            </div>
            <button className="btn-primary">{t("startButton")}</button>
          </form>
        </details>
      )}

      {official.length > 0 && <h2 className="section-title">{t("played")}</h2>}
      {official.length > 0 && (
        <div className="card flex flex-col divide-y divide-slate-100 p-0">
          {official.map((m) => (
            <div key={m.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold">
                  {m.player_name}
                  {m.ranking ? <span className="font-normal text-slate-500"> {m.ranking}</span> : null}
                </div>
                {m.opponent_name && (
                  <div className="truncate text-xs text-slate-500">
                    {t("vs", { name: m.opponent_ranking ? `${m.opponent_name} (${m.opponent_ranking})` : m.opponent_name })}
                  </div>
                )}
                <SetChips sets={setsOf(m)} />
              </div>
              <span className={`shrink-0 font-extrabold ${m.won ? "text-brand" : m.won === false ? "text-red-700" : "text-slate-600"}`}>
                {gameScore(m)}
              </span>
            </div>
          ))}
        </div>
      )}
      {official.length === 0 && done.length > 0 && <h2 className="section-title">{t("played")}</h2>}
      {official.length === 0 && done.length > 0 && (
        <div className="card flex flex-col divide-y divide-slate-100 p-0">
          {done.map((g) => (
            <Link key={g.id} href={`/live/game/${g.id}`} className="flex items-center justify-between gap-3 px-4 py-2.5">
              <span className="min-w-0 text-sm">
                {g.player_name}
                {g.opponent_name ? <span className="text-slate-500"> – {g.opponent_name}</span> : null}
                <SetChips sets={g.sets} />
              </span>
              <span className={`shrink-0 font-extrabold ${g.sets_us > g.sets_them ? "text-brand" : "text-red-700"}`}>
                {g.sets_us}-{g.sets_them}
              </span>
            </Link>
          ))}
        </div>
      )}
      {info.score === null && info.kind === "interclub" && info.games.length > 0 && (
        <p className="text-xs text-slate-500">{t("tabtNote")}</p>
      )}
      {info.can_view && (
        <Link href={`/matches/${id}`} className="btn-secondary text-center">
          {t("openMatch")}
        </Link>
      )}
    </div>
  );
}

function SetChips({ sets }: { sets: string[] }) {
  if (sets.length === 0) return null;
  return (
    <span className="mt-1 flex flex-wrap gap-1 text-xs text-slate-600">
      {sets.map((x, i) => {
        const [a, b] = x.split("-").map(Number);
        return (
          <span key={i} className={`rounded-md px-1.5 py-0.5 tabular-nums ${a > b ? "bg-teal-50 text-teal-800" : "bg-slate-100"}`}>
            {x}
          </span>
        );
      })}
    </span>
  );
}

function GameCard({ g, sub, enter }: { g: Game; sub: string; enter: string }) {
  return (
    <Link href={`/live/game/${g.id}`} className="card flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="font-bold">
            {g.player_name} {g.ranking ? <span className="font-normal text-slate-500">{g.ranking}</span> : null}
          </div>
          <div className="truncate text-xs text-slate-500">{sub}</div>
        </div>
        <div className="shrink-0 text-right">
          <div className="text-xl font-black">{g.sets_us} – {g.sets_them}</div>
          <div className="text-xs font-bold text-red-600">{g.cur_us}-{g.cur_them}</div>
        </div>
      </div>
      {g.sets.length > 0 && (
        <div className="flex flex-wrap gap-1.5 text-xs text-slate-600">
          {g.sets.map((s, i) => (
            <span key={i} className="rounded-lg bg-slate-100 px-2 py-0.5">{s}</span>
          ))}
        </div>
      )}
      {g.can_enter && <span className="text-xs font-bold text-brand">{enter} ›</span>}
    </Link>
  );
}
