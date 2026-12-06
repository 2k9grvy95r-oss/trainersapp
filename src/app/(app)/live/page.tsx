import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { getCurrentContext } from "@/lib/context";
import { supabaseEnv } from "@/lib/env";
import { LiveRefresh } from "@/components/live-refresh";
import { dayLabel, hhmm, teamScore, type LiveEvent } from "@/lib/live";

type SelGame = {
  game_id: string;
  day: string;
  event_id: string;
  event_name: string;
  player_id: string;
  player_name: string;
  club_name: string;
  group_name: string;
  opponent_name: string | null;
  sets: string[];
  sets_us: number;
  sets_them: number;
  cur_us: number;
  cur_them: number;
  status: "live" | "done";
};

type MatchDay = {
  slot: "current" | "previous" | "next";
  club_name: string;
  event_id: string;
  week_name: string | null;
  date: string;
  start_time: string | null;
  our_team: string;
  their_team: string;
  is_home: boolean;
  score: string | null;
  won: boolean | null;
  games_live: number;
  games_won: number;
  games_lost: number;
};

type SelMatch = {
  group_name: string;
  player_id: string;
  player_name: string;
  club_name: string;
  kind: "played" | "next";
  event_id: string;
  date: string;
  start_time: string | null;
  title: string | null;
  won: number | null;
  lost: number | null;
};

function LiveDot({ label }: { label: string }) {
  return <span className="text-[11px] font-extrabold text-red-600">● {label}</span>;
}

// Today's matches to follow live: the own club(s) and the players of one's selections,
// all in one list when someone has several roles, with filter buttons on top.
export default async function LivePage({ searchParams }: PageProps<"/live">) {
  const { f } = await searchParams;
  const filter = typeof f === "string" ? f : "all";
  const t = await getTranslations("live");
  const locale = await getLocale();
  const { supabase, user } = await requireUser();
  const { current } = await getCurrentContext(supabase, user.id);
  const [{ data: ev }, { data: sel }, { data: nx }, { data: sm }, { data: cx }] = await Promise.all([
    supabase.rpc("live_club_events"),
    supabase.rpc("live_selection_games"),
    supabase.rpc("live_matchdays"),
    supabase.rpc("live_selection_matches"),
    current && current.scope_type !== "platform"
      ? supabase.rpc("live_context", { p_role: current.role, p_scope_type: current.scope_type, p_scope_id: current.scope_id })
      : Promise.resolve({ data: null }),
  ]);
  // Only what belongs to the selected profile (Nico): a club profile sees its club, a
  // province/wing/federation profile its selection groups. Admin (platform) sees everything.
  const scope = cx as { kind: string; name: string }[] | null;
  const inClub = (c: string) => !scope || scope.some((x) => x.kind === "club" && x.name === c);
  const inGroup = (g: string) => !scope || scope.some((x) => x.kind === "group" && x.name === g);
  const selMatches = ((sm ?? []) as SelMatch[]).filter((m) => inGroup(m.group_name));
  const matchdays = ((nx ?? []) as MatchDay[]).filter((n) => inClub(n.club_name) && (filter === "all" || filter === `c:${n.club_name}`));
  const longDate = (d: string) =>
    new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
  const events = ((ev ?? []) as LiveEvent[]).filter((e) => inClub(e.club_name));
  const games = ((sel ?? []) as SelGame[]).filter((g) => inGroup(g.group_name));

  const clubs = [...new Set([...events.map((e) => e.club_name), ...matchdays.map((m) => m.club_name)])];
  const groups = [...new Set([...games.map((g) => g.group_name), ...selMatches.map((m) => m.group_name)])];
  const chips = [
    { key: "all", label: t("all"), n: matchdays.filter((m) => m.slot === "current").length + games.length + selMatches.length },
    ...clubs.map((c) => ({ key: `c:${c}`, label: c, n: matchdays.filter((m) => m.club_name === c && m.slot === "current").length + events.filter((e) => e.club_name === c && e.kind !== "interclub").length })),
    ...groups.map((g) => ({ key: `g:${g}`, label: g, n: games.filter((x) => x.group_name === g).length + selMatches.filter((x) => x.group_name === g).length })),
  ];
  const showClub = (c: string) => filter === "all" || filter === `c:${c}`;
  const showGroup = (g: string) => filter === "all" || filter === `g:${g}`;
  const { url, key } = supabaseEnv();
  // Matches being played right now come first (Nico), then the next match per team.
  const liveEvents = events.filter((e) => e.kind !== "interclub" && e.games_live > 0 && showClub(e.club_name));
  const liveGames = games.filter((g) => g.status === "live" && showGroup(g.group_name));
  // Interclub matches come per match day (Nico): this week live on top, then the previous
  // match day with results and the next one. Tournaments stay in their own list.
  const cur = matchdays.filter((m) => m.slot === "current");
  const prev = matchdays.filter((m) => m.slot === "previous");
  const next = matchdays.filter((m) => m.slot === "next");
  const others = events.filter((e) => e.kind !== "interclub");
  const dayTitle = (label: string, list: MatchDay[]) => {
    const weeks = [...new Set(list.map((m) => m.week_name).filter(Boolean))] as string[];
    const w = weeks.length === 1 ? (/^\d+$/.test(weeks[0]) ? t("matchDay", { n: weeks[0] }) : weeks[0]) : null;
    return [label, w].filter(Boolean).join(" · ");
  };
  const curCard = (m: MatchDay) => {
    const started = m.games_live + m.games_won + m.games_lost > 0;
    return (
      <Link key={m.event_id} href={`/live/${m.event_id}`} className="card flex flex-col gap-1.5">
        <div className="flex items-center justify-between text-xs text-slate-500">
          <span>{dayLabel(m.date, locale)}</span>
          {m.games_live > 0 ? (
            <LiveDot label={t("liveNow", { n: m.games_live })} />
          ) : m.score ? (
            <span>{t("official")}</span>
          ) : m.start_time ? (
            <span>{t("startsAt", { time: hhmm(m.start_time)! })}</span>
          ) : null}
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
          <span className="font-bold">{m.our_team}</span>
          <span className={`text-2xl font-black ${m.won === false ? "text-red-700" : "text-brand"}`}>
            {m.score === "af" ? t("cancelled") : m.score ?? (started ? `${m.games_won} – ${m.games_lost}` : "–")}
          </span>
          <span className="text-right font-bold">{m.their_team}</span>
        </div>
      </Link>
    );
  };
  const tile = (m: MatchDay) => (
    <Link key={m.event_id} href={`/live/${m.event_id}`} className="card flex min-w-0 flex-col gap-1 p-3">
      <div className="flex items-baseline justify-between gap-2">
        <span className="truncate font-extrabold">{m.our_team}</span>
        {m.score ? (
          <span className={`shrink-0 font-black tabular-nums ${m.won ? "text-brand" : m.won === false ? "text-red-700" : "text-slate-600"}`}>{m.score === "af" ? t("cancelled") : m.score}</span>
        ) : null}
      </div>
      <div className="truncate text-xs text-slate-600">{t("vs", { name: m.their_team })}</div>
      {!m.score && (
        <div className="text-xs font-semibold text-brand">
          {longDate(m.date)}{m.start_time ? ` · ${hhmm(m.start_time)}` : ""}
        </div>
      )}
    </Link>
  );

  const eventCard = (e: LiveEvent) => {
    const started = e.games_live + e.games_won + e.games_lost > 0;
    return (
      <Link key={e.event_id} href={`/live/${e.event_id}`} className="card flex flex-col gap-1.5">
        <div className="flex items-center justify-between text-xs text-slate-500">
          <span>{[dayLabel(e.date, locale), e.kind === "interclub" ? t("interclub") : t("tournament")].filter(Boolean).join(" · ")}</span>
          {e.games_live > 0 ? (
            <LiveDot label={t("liveNow", { n: e.games_live })} />
          ) : e.tabt_score ? (
            <span>{t("official")}</span>
          ) : !started && e.start_time ? (
            <span>{t("startsAt", { time: hhmm(e.start_time)! })}</span>
          ) : null}
        </div>
        {e.home_team && e.away_team ? (
          <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
            <span className="font-bold">{e.home_team}</span>
            <span className="text-2xl font-black text-brand">{e.tabt_score ?? (started ? teamScore(e) : "–")}</span>
            <span className="text-right font-bold">{e.away_team}</span>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold">{e.name}</span>
            {started && <span className="text-lg font-black text-brand">{t("wonLost", { won: e.games_won, lost: e.games_lost })}</span>}
          </div>
        )}
      </Link>
    );
  };

  const selRow = (g: SelGame) => (
    <Link key={g.game_id} href={`/live/${g.event_id}`} className="flex items-center justify-between gap-3 px-4 py-3">
      <div className="min-w-0">
        <div className="font-bold">{g.player_name}</div>
        <div className="truncate text-xs text-slate-500">
          {[dayLabel(g.day, locale), g.club_name, g.event_name].filter(Boolean).join(" · ")}
          {g.opponent_name ? ` · ${t("vs", { name: g.opponent_name })}` : ""}
        </div>
      </div>
      <div className="shrink-0 text-right">
        <div className="text-xl font-black">{g.sets_us} – {g.sets_them}</div>
        {g.status === "live" ? (
          <div className="text-xs font-bold text-red-600">{t("inSet", { us: g.cur_us, them: g.cur_them, set: g.sets.length + 1 })}</div>
        ) : (
          <div className="text-xs text-slate-500">{g.sets_us > g.sets_them ? t("won") : t("lost")}</div>
        )}
      </div>
    </Link>
  );

  // Official results (TabT/coach) of the last 3 days and the next match of a selection player.
  const selMatchRow = (m: SelMatch) => (
    <Link key={`${m.player_id}-${m.event_id}`} href={`/live/${m.event_id}`} className="flex items-center justify-between gap-3 px-4 py-3">
      <div className="min-w-0">
        <div className="font-bold">{m.player_name}</div>
        <div className="truncate text-xs text-slate-500">{[m.club_name, m.title].filter(Boolean).join(" · ")}</div>
      </div>
      {m.kind === "played" ? (
        <div className="shrink-0 text-right">
          <div className={`text-xl font-black ${(m.won ?? 0) > (m.lost ?? 0) ? "text-brand" : ""}`}>{m.won}/{(m.won ?? 0) + (m.lost ?? 0)}</div>
          <div className="text-xs text-slate-500">{dayLabel(m.date, locale)}</div>
        </div>
      ) : (
        <div className="shrink-0 text-right">
          <div className="text-sm font-bold text-brand">{longDate(m.date)}</div>
          <div className="text-xs text-slate-500">{m.start_time ? hhmm(m.start_time) : t("nextShort")}</div>
        </div>
      )}
    </Link>
  );

  return (
    <div className="flex flex-col gap-4">
      <LiveRefresh url={url} anonKey={key} />
      <div>
        <h1 className="page-title">{t("title")}</h1>
        <p className="text-sm text-slate-600">{t("intro")}</p>
      </div>
      {chips.length > 2 && (
        <div className="flex flex-wrap gap-1.5">
          {chips.map((c) => (
            <Link
              key={c.key}
              href={c.key === "all" ? "/live" : `/live?f=${encodeURIComponent(c.key)}`}
              className={`rounded-full px-3.5 py-2 text-sm ${
                filter === c.key ? "bg-brand font-bold text-white" : "bg-white text-slate-700 ring-1 ring-slate-900/5"
              }`}
            >
              {c.label} ({c.n})
            </Link>
          ))}
        </div>
      )}

      {matchdays.length === 0 && others.length === 0 && games.length === 0 && selMatches.length === 0 && (
        <p className="card text-sm text-slate-600">{t("empty")}</p>
      )}

      {cur.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-xs font-bold text-red-600">● {dayTitle(t("thisMatchDay"), cur)}</h2>
          {cur.map(curCard)}
        </section>
      )}

      {liveEvents.length + liveGames.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-xs font-bold text-red-600">● {t("nowLive")}</h2>
          {liveEvents.map(eventCard)}
          {liveGames.length > 0 && (
            <div className="card flex flex-col divide-y divide-slate-100 p-0">{liveGames.map(selRow)}</div>
          )}
        </section>
      )}

      {prev.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-xs font-bold text-slate-500">{dayTitle(t("previousMatchDay"), prev)}</h2>
          <div className="grid grid-cols-2 gap-2">{prev.map(tile)}</div>
        </section>
      )}

      {next.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-xs font-bold text-slate-500">{dayTitle(t("nextMatchDay"), next)}</h2>
          <div className="grid grid-cols-2 gap-2">{next.map(tile)}</div>
        </section>
      )}

      {clubs.filter(showClub).map((club) => {
        const rest = others.filter((e) => e.club_name === club && e.games_live === 0);
        if (rest.length === 0) return null;
        return (
          <section key={club} className="flex flex-col gap-2">
            <h2 className="text-xs font-bold text-slate-500">{t("myClub", { club })}</h2>
            {rest.map(eventCard)}
          </section>
        );
      })}

      {groups.filter(showGroup).map((group) => {
        const rest = games.filter((g) => g.group_name === group && g.status !== "live");
        const official = selMatches.filter((m) => m.group_name === group);
        if (rest.length === 0 && official.length === 0) return null;
        return (
          <section key={group} className="flex flex-col gap-2">
            <h2 className="text-xs font-bold text-slate-500">{t("selection", { group })}</h2>
            <div className="card flex flex-col divide-y divide-slate-100 p-0">
              {rest.map(selRow)}
              {official.map(selMatchRow)}
            </div>
          </section>
        );
      })}
    </div>
  );
}
