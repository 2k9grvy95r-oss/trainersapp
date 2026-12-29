#!/usr/bin/env python3
"""Import clubs and players from TabT (VTTL and AFTT) into the trainersapp database.

TabT is the SOAP API of the Belgian table tennis federations (docs: https://api.frenoy.net).

  python scripts/tabt/import_tabt.py --database-url "$SUPABASE_DB_URL" \
      --federation both --players app_clubs [--dry-run]

What it does:
  * GetClubs: inserts new clubs and updates name/province of existing ones (matched on the TabT club code).
  * GetMembers (men + women lists): inserts or updates players of the chosen clubs, matched on the
    TabT member number. Names, ranking and club are updated; data a club entered itself
    (birth date, play style, left-handed) is kept unless TabT returns a value.
  * Players are never deleted. Players that are no longer listed are only counted in the report.
  * GetMembers with results (same clubs): tournament games of the club's players become one
    event per tournament (kind 'tournament') and one match per game, with the set score.
  * GetMatches (clubs that use the app, current season): each team match becomes an event of the
    club, each game of one of the club's players a match with set scores (details need a TabT login).
    Coach comments and ratings stay: rows are matched on the TabT keys.
  * Ranking history: the ranking of every imported player is kept per season (public.player_ranking).
  * Earlier seasons (once per app club, --history-seasons): rankings and individual results
    (interclub and tournaments) for the head-to-head (public.tabt_result).
  * Interclub preparation: for app-club matches of the next 3 weeks, the players who played for
    the opposing team this season (public.event_opponent), from the division's match sheets.

Privacy: names, rankings and clubs are public in TabT. Only club staff and the player's own trainers
see more than name, club and ranking in the app (row level security).
Birth dates are only returned by TabT for accounts with administrative rights; without a birth
date the app treats a player as a minor (safest default).

Credentials are optional: an admin sets them in the app (Meer > Alle clubs > TabT-koppeling), or the
TABT_ACCOUNT / TABT_PASSWORD environment variables override them. Without them TabT still returns
clubs, names and rankings.
"""
from __future__ import annotations

import argparse
import html
import json
import os
import re
import sys
import threading
import time
from dataclasses import dataclass, field

ENDPOINTS = {
    "VTTL": "https://api.vttl.be/?wsdl",
    "AFTT": "https://resultats.aftt.be/api/?wsdl",
}

# Club codes start with a province prefix, e.g. "A123", "OVL045", "VLB-225", "L029", "H123", "LGH012".
PREFIX_TO_PROVINCE = {
    "A": "ANT",
    "OVL": "OVL",
    "WVL": "WVL",
    "VLB": "VBR",
    "L": "LIM",
    "H": "HAI",
    "LGH": "LIE",
    "N": "NAM",
    "LX": "LUX",
    "BBW": "BBW",
    "BXL": "BBW",
}

# Both TabT servers list the clubs of both wings; each wing only handles its own provinces,
# otherwise every app club is fetched twice (and TabT's quota runs out).
WING_PROVINCES = {
    "VTTL": {"ANT", "OVL", "WVL", "VBR", "LIM"},
    "AFTT": {"HAI", "LIE", "NAM", "LUX", "BBW"},
}
QUOTA_WAIT = 60      # seconds to wait when TabT says the quota is exceeded
QUOTA_RETRIES = 20   # at most 20 minutes per call

# Fallback on the TabT category name of the club.
NAME_TO_PROVINCE = [  # checked in this order, so "brabant wallon" wins over "bruxelles"
    ("luxemb", "LUX"),       # Luxembourg / Luxemburg (before "limburg"-like codes)
    ("limburg", "LIM"),
    ("antwerp", "ANT"),
    ("oost-vl", "OVL"),
    ("o.-vl", "OVL"),
    ("west-vl", "WVL"),
    ("w.-vl", "WVL"),
    ("vlaams-brabant", "VBR"),
    ("vlaams brabant", "VBR"),
    ("vl.-b", "VBR"),
    ("brabant wallon", "BBW"),
    ("waals-brabant", "BBW"),
    ("brussel", "VBR"),
    ("bruxelles", "BBW"),
    ("hainaut", "HAI"),
    ("henegouwen", "HAI"),
    ("liège", "LIE"),
    ("liege", "LIE"),
    ("luik", "LIE"),
    ("namur", "NAM"),
    ("namen", "NAM"),
]


@dataclass
class Report:
    clubs_seen: int = 0
    clubs_new: int = 0
    clubs_updated: int = 0
    clubs_unmatched: list[str] = field(default_factory=list)
    player_clubs: int = 0
    players_seen: int = 0
    players_with_birth: int = 0
    players_new: int = 0
    players_updated: int = 0
    players_not_listed: int = 0
    match_clubs: int = 0
    team_matches: int = 0
    events_new: int = 0
    events_updated: int = 0
    games: int = 0
    games_without_player: int = 0
    games_not_played: int = 0
    details_missing: int = 0
    tournaments: int = 0
    tournament_games: int = 0
    rankings_new: int = 0
    history_clubs: int = 0
    history_results: int = 0
    opponent_events: int = 0
    upcoming_events: int = 0
    upcoming_without_division: int = 0
    upcoming_divisions: int = 0
    division_matches: int = 0
    division_details: int = 0
    standings: int = 0
    points_new: int = 0
    opponent_players: int = 0
    errors: list[str] = field(default_factory=list)
    with_credentials: bool = False
    categories: dict = field(default_factory=dict)  # (TabT category name, province code) -> clubs

    def markdown(self, dry_run: bool) -> str:
        lines = [
            "## TabT-import" + (" (proefdraai, niets bewaard)" if dry_run else ""),
            "",
            "| | Aantal |",
            "| --- | ---: |",
            f"| TabT-login gebruikt | {'ja' if self.with_credentials else 'nee'} |",
            f"| Clubs in TabT | {self.clubs_seen} |",
            f"| Nieuwe clubs | {self.clubs_new} |",
            f"| Bijgewerkte clubs | {self.clubs_updated} |",
            f"| Clubs zonder provincie (overgeslagen) | {len(self.clubs_unmatched)} |",
            f"| Clubs waarvan spelers opgehaald zijn | {self.player_clubs} |",
            f"| Spelers in TabT | {self.players_seen} |",
            f"| Spelers met geboortedatum van TabT | {self.players_with_birth} |",
            f"| Nieuwe spelers | {self.players_new} |",
            f"| Bijgewerkte spelers | {self.players_updated} |",
            f"| Spelers in de app die niet meer in TabT staan | {self.players_not_listed} |",
            f"| Clubs waarvan interclubwedstrijden opgehaald zijn | {self.match_clubs} |",
            f"| Interclubwedstrijden in TabT | {self.team_matches} |",
            f"| Nieuwe wedstrijden in de app | {self.events_new} |",
            f"| Bijgewerkte wedstrijden in de app | {self.events_updated} |",
            f"| Individuele partijen van onze spelers | {self.games} |",
            f"| Nieuwe klassementen in de geschiedenis | {self.rankings_new} |",
            f"| Clubs met vorige seizoenen opgehaald | {self.history_clubs} |",
            f"| Partijen uit vorige seizoenen | {self.history_results} |",
            f"| Komende interclubwedstrijden (3 weken) met / zonder reeks | {self.upcoming_events} / {self.upcoming_without_division} |",
            f"| Standen van reeksen / nieuwe ELO-punten | {self.standings} / {self.points_new} |",
            f"| Reeksen opgehaald / wedstrijden / met wedstrijdblad | {self.upcoming_divisions} / {self.division_matches} / {self.division_details} |",
            f"| Komende wedstrijden met spelers van de tegenploeg | {self.opponent_events} |",
            f"| Spelers van tegenploegen | {self.opponent_players} |",
            f"| Partijen van spelers die (nog) niet in de app staan | {self.games_without_player} |",
            f"| Verwijderde partijen van afgelaste wedstrijden en forfaits | {self.games_not_played} |",
            f"| Gespeelde wedstrijden zonder details (TabT-login nodig of nog niet ingevuld) | {self.details_missing} |",
            f"| Tornooien met spelers van onze clubs | {self.tournaments} |",
            f"| Tornooipartijen van onze spelers | {self.tournament_games} |",
        ]
        if self.categories:
            lines += ["", "| TabT-categorie | Provincie in de app | Clubs |", "| --- | --- | ---: |"]
            for (cat, prov), n in sorted(self.categories.items()):
                lines.append(f"| {cat} | {prov} | {n} |")
        if self.clubs_unmatched:
            lines += ["", "Clubs zonder provincie: " + ", ".join(self.clubs_unmatched[:50])]
        if self.errors:
            lines += ["", "### Fouten", *[f"- {e}" for e in self.errors[:50]]]
        return "\n".join(lines) + "\n"


def province_for(code: str, category_name: str | None, wing: str | None = None) -> str | None:
    """The province of a club: the TabT category name first (it names the province),
    the club code prefix only as a fallback. Brussels follows the wing (VTTL -> VBR, AFTT -> BBW)."""
    name = (category_name or "").lower()
    if ("brussel" in name or "bruxelles" in name) and "brabant" not in name and wing:
        return "VBR" if wing == "VTTL" else "BBW"
    for needle, prov in NAME_TO_PROVINCE:
        if needle in name:
            return prov
    m = re.match(r"^([A-Z]+)", code.upper())
    if m and m.group(1) in PREFIX_TO_PROVINCE:
        return PREFIX_TO_PROVINCE[m.group(1)]
    return None


def own_wing(club, fed: str) -> bool:
    """Clubs of this wing's provinces (and clubs without a known province, which are reported)."""
    code = str(get(club, "UniqueIndex") or "").strip().upper()
    prov = province_for(code, html.unescape(str(get(club, "CategoryName") or "")), fed)
    return prov is None or prov in WING_PROVINCES[fed]


def as_list(value):
    if value is None:
        return []
    if isinstance(value, list):
        return value
    return [value]


def get(obj, name, default=None):
    if obj is None:
        return default
    if isinstance(obj, dict):
        return obj.get(name, default)
    return getattr(obj, name, default)


def log(msg: str) -> None:
    """Progress in the Actions log (the report only comes at the end)."""
    print(time.strftime("%H:%M:%S"), msg, flush=True)


class TabT:
    def __init__(self, wsdl: str, account: str | None, password: str | None, pause: float):
        from zeep import Client, Settings  # imported here so --help works without zeep

        self.client = Client(wsdl, settings=Settings(strict=False, xml_huge_tree=True))
        self.credentials = {"Account": account, "Password": password} if account and password else None
        self.pause = pause
        self._women: list[int] | None = None
        self._index_lists: dict[int, str] = {}  # player category -> strength list ("women", "veterans", "youth")

    def call(self, name: str, **params):
        if self.credentials:
            params["Credentials"] = self.credentials
        # TabT limits how much one caller may ask in a sliding window ("Quota exceeded [31876 > 30000]").
        # Wait until the window has room again instead of skipping the club.
        for attempt in range(QUOTA_RETRIES + 1):
            try:
                result = getattr(self.client.service, name)(**params)
                break
            except Exception as e:  # noqa: BLE001
                if "quota" not in str(e).lower() or attempt == QUOTA_RETRIES:
                    raise
                log(f"TabT-quotum bereikt bij {name}, {QUOTA_WAIT} s wachten")
                time.sleep(QUOTA_WAIT)
        time.sleep(self.pause)
        return result

    def clubs(self):
        return as_list(get(self.call("GetClubs"), "ClubEntries"))

    def women_categories(self) -> list[int]:
        """Player categories differ per season; find the women's list(s) by name."""
        if self._women is None:
            self._women = []
            try:
                res = self.call("GetPlayerCategories")
                for c in as_list(get(res, "PlayerCategoryEntries")):
                    label = f"{get(c, 'Name') or ''} {get(c, 'ShortName') or ''}".lower()
                    if get(c, "UniqueIndex") is None:
                        continue
                    number = int(get(c, "UniqueIndex"))
                    short = str(get(c, "ShortName") or "").upper()
                    women = bool(re.search(r"dam|wom|fem|vrouw|lad", label))
                    if women:
                        self._women.append(number)
                    # The strength lists of the interclub, for the index (the men's list is the default list).
                    if short == "SEN" and women:
                        self._index_lists[number] = "women"
                    elif short == "VET" and not women:
                        self._index_lists[number] = "veterans"
                    elif short == "YOU" and not women and not re.search(r"meisjes|fille", label):
                        self._index_lists[number] = "youth"
            except Exception:  # noqa: BLE001 - men only if the categories cannot be read
                pass
        return self._women

    def current_season(self):
        try:
            return get(self.call("GetSeasons"), "CurrentSeason")
        except Exception:  # noqa: BLE001 - TabT uses the current season by default
            return None

    def team_matches(self, club: str, season, with_details: bool):
        params = {"Club": club, "ShowDivisionName": "short", "WithDetails": with_details}
        if season is not None:
            params["Season"] = season
        return as_list(get(self.call("GetMatches", **params), "TeamMatchesEntries"))

    def division_matches(self, division_id: int, season):
        params = {"DivisionId": division_id, "WithDetails": True}
        if season is not None:
            params["Season"] = season
        return as_list(get(self.call("GetMatches", **params), "TeamMatchesEntries"))

    def division_ranking(self, division_id: int):
        res = self.call("GetDivisionRanking", DivisionId=division_id)
        return get(res, "DivisionName"), as_list(get(res, "RankingEntries"))

    def results(self, club: str, season):
        """Individual results of all members of a club (interclub and tournaments)."""
        params = {"Club": club, "WithResults": True}
        if season is not None:
            params["Season"] = season
        return as_list(get(self.call("GetMembers", **params), "MemberEntries"))

    def members(self, club: str, extended: bool):
        found = {}
        # Default category (men / general list), then the women's list(s).
        women = self.women_categories()
        lists = [None] + women + [c for c in self._index_lists if c not in women]
        for category in lists:
            params = {"Club": club, "ExtendedInformation": extended}
            if category is None:
                params["RankingPointsInformation"] = True
            if category is not None:
                params["PlayerCategory"] = category
            res = self.call("GetMembers", **params)
            for m in as_list(get(res, "MemberEntries")):
                idx = get(m, "UniqueIndex")
                if idx is None:
                    continue
                entry = found.setdefault(str(idx), {"member": m, "ranking": None, "ranking_women": None, "index": {}, "points": None})
                if category is None:
                    entry["ranking"] = get(m, "Ranking")
                    entry["points"] = elo_points(m)
                elif category in women:
                    entry["ranking_women"] = get(m, "Ranking")
                kind = "men" if category is None else self._index_lists.get(category)
                if kind and get(m, "RankingIndex") is not None:
                    entry["index"][kind] = int(get(m, "RankingIndex"))
        return found


def parse_scores(raw, home_sets, away_sets, home_view: bool) -> tuple[list[str], int | None, int | None]:
    """TabT writes the loser's points per set, '-' when the away player won the set:
    '7/-4/8/5' is 11-7, 4-11, 11-8, 11-5 (home first). Returned from the player's side."""
    sets = []
    for part in str(raw or "").split("/"):
        part = part.strip()
        if not part or not re.fullmatch(r"-?\d+", part):
            continue
        away_won = part.startswith("-")
        loser = int(part.lstrip("-"))
        winner = max(11, loser + 2)
        home, away = (loser, winner) if away_won else (winner, loser)
        sets.append(f"{home}-{away}" if home_view else f"{away}-{home}")
    mine, theirs = (home_sets, away_sets) if home_view else (away_sets, home_sets)
    return sets, (int(mine) if mine is not None else None), (int(theirs) if theirs is not None else None)


# A cancelled match ("0-0 (af)") or a forfeit ("16-0 ff", "fg") was never played: its games
# are not real games and must not count in any statistic (review 2026-12-06).
NOT_PLAYED = re.compile(r"\b(af|ff|fg)\b", re.IGNORECASE)

# Imported games of an event that nobody worked on yet (no score, note, tagged point or
# tactic board): those may be removed when TabT says they were never played.
DELETE_BARE_GAMES = """
    delete from public.match m
    where m.event_id = %s and m.tabt_position is not null {extra}
      and not exists (select 1 from public.match_rating x where x.match_id = m.id)
      and not exists (select 1 from public.match_note x where x.match_id = m.id)
      and not exists (select 1 from public.staff_note x where x.match_id = m.id)
      and not exists (select 1 from public.match_point x where x.match_id = m.id)
      and not exists (select 1 from public.tactic_board x where x.match_id = m.id)
"""


def first(value):
    items = as_list(value)
    return items[0] if items else None


def sync_club_matches(cur, api, club_code: str, club_id, season, with_details: bool, report: Report,
                      only_date: str | None = None):
    """Team matches of one app club become events; games of the club's players become matches.
    Ratings and comments stay: events and matches are matched on the TabT keys."""
    entries = api.team_matches(club_code, season, with_details)
    report.match_clubs += 1
    for e in entries:
        unique = str(get(e, "MatchUniqueId") or "").strip()
        match_no = str(get(e, "MatchId") or "").strip()
        date = get(e, "Date")
        if not date or not (unique or match_no):
            continue
        if only_date and str(date)[:10] != only_date:
            continue  # quick run for today's results: leave the rest of the season alone
        # Matches still to be played may come without a unique id: keep them under the match
        # number (so the LIVE screen can show the next match per team) and move them to the
        # unique id once TabT gives one.
        fallback = f"M:{season}:{match_no}" if match_no else None
        if unique and fallback:
            cur.execute(
                "update public.event set tabt_unique_id = %s where club_id = %s and tabt_unique_id = %s"
                " and not exists (select 1 from public.event x where x.club_id = %s and x.tabt_unique_id = %s)",
                (unique, club_id, fallback, club_id, unique),
            )
        unique = unique or fallback
        report.team_matches += 1
        home_club = str(get(e, "HomeClub") or "").upper()
        home_team = (get(e, "HomeTeam") or "").strip()
        away_team = (get(e, "AwayTeam") or "").strip()
        we_are_home = home_club == club_code
        score = get(e, "Score")
        venue = get(e, "VenueEntry")
        venue = first(venue)
        location = " ".join(filter(None, [get(venue, "Name"), get(venue, "Street"), get(venue, "Town")])) or None
        start = get(e, "Time")
        cur.execute(
            """
            insert into public.event (club_id, kind, name, date, location, tabt_unique_id, tabt_match_id,
                                      home_team, away_team, score, week_name, division, start_time, is_home,
                                      opponent_club, tabt_division_id, synced_at)
            values (%s, 'interclub', %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, now())
            on conflict (tabt_unique_id, club_id) where tabt_unique_id is not null do update set
              name = excluded.name, date = excluded.date, location = coalesce(excluded.location, public.event.location),
              tabt_match_id = excluded.tabt_match_id, home_team = excluded.home_team, away_team = excluded.away_team,
              score = excluded.score, week_name = excluded.week_name, division = excluded.division,
              start_time = excluded.start_time, is_home = excluded.is_home,
              opponent_club = excluded.opponent_club, tabt_division_id = excluded.tabt_division_id, synced_at = now()
            returning id, (xmax = 0)
            """,
            (club_id, f"{home_team} – {away_team}", date, location, unique, get(e, "MatchId"),
             home_team, away_team, score, get(e, "WeekName"), get(e, "DivisionName"), start or None, we_are_home,
             str(get(e, "AwayClub" if we_are_home else "HomeClub") or "").upper() or None,
             int(get(e, "DivisionId")) if get(e, "DivisionId") is not None else None),
        )
        event_id, inserted = cur.fetchone()
        if inserted:
            report.events_new += 1
        else:
            report.events_updated += 1

        if score and NOT_PLAYED.search(str(score)):
            cur.execute(DELETE_BARE_GAMES.format(extra=""), (event_id,))
            report.games_not_played += cur.rowcount
            continue
        details = first(get(e, "MatchDetails"))
        if not details or not get(details, "DetailsCreated"):
            if score:
                report.details_missing += 1
            continue
        side = "HomePlayers" if we_are_home else "AwayPlayers"
        other = "AwayPlayers" if we_are_home else "HomePlayers"
        ours = {int(get(p, "UniqueIndex")): p for p in as_list(get(first(get(details, side)), "Players")) if get(p, "UniqueIndex")}
        theirs = {int(get(p, "UniqueIndex")): p for p in as_list(get(first(get(details, other)), "Players")) if get(p, "UniqueIndex")}
        if not ours:
            continue
        cur.execute("select member_number, id from public.player where member_number = any(%s)", ([str(i) for i in ours],))
        players = {int(k): v for k, v in cur.fetchall()}
        for idx, pid in players.items():
            cur.execute("insert into public.event_player (event_id, player_id) values (%s, %s) on conflict do nothing",
                        (event_id, pid))
        for g in as_list(get(details, "IndividualMatchResults")):
            mine_idx = get(g, "HomePlayerUniqueIndex" if we_are_home else "AwayPlayerUniqueIndex")
            opp_idx = get(g, "AwayPlayerUniqueIndex" if we_are_home else "HomePlayerUniqueIndex")
            # The index is a list (TabT allows two players for a double): one player is a
            # singles game, two players a double, which is not an individual result.
            if isinstance(mine_idx, list):
                if len(mine_idx) != 1:
                    continue
                mine_idx = mine_idx[0]
            if isinstance(opp_idx, list):
                opp_idx = opp_idx[0] if len(opp_idx) == 1 else None
            if not mine_idx or int(mine_idx) not in ours:
                continue  # doubles or a game without our player
            report.games += 1
            pid = players.get(int(mine_idx))
            if not pid:
                report.games_without_player += 1
                continue
            sets, mine_sets, opp_sets = parse_scores(get(g, "Scores"), get(g, "HomeSetCount"), get(g, "AwaySetCount"), we_are_home)
            forfeit_mine = bool(get(g, "IsHomeForfeited" if we_are_home else "IsAwayForfeited"))
            forfeit_opp = bool(get(g, "IsAwayForfeited" if we_are_home else "IsHomeForfeited"))
            if forfeit_mine or forfeit_opp:
                # A game won or lost by forfeit was not played: not stored, and removed if an
                # earlier import stored it.
                cur.execute(DELETE_BARE_GAMES.format(extra="and m.tabt_position = %s"),
                            (event_id, int(get(g, "Position") or 0)))
                report.games_not_played += cur.rowcount
                continue
            if mine_sets is not None and opp_sets is not None and mine_sets != opp_sets:
                won = mine_sets > opp_sets
            else:
                won = None
            opp = theirs.get(int(opp_idx)) if opp_idx else None
            opp_name = " ".join(filter(None, [(get(opp, "FirstName") or "").strip().title(),
                                               (get(opp, "LastName") or "").strip().title()])) or None
            cur.execute(
                """
                insert into public.match (event_id, player_id, opponent_name, opponent_ranking, opponent_member,
                                          sets, won, tabt_position, set_score)
                values (%s, %s, %s, %s, %s, %s, %s, %s, %s)
                on conflict (event_id, tabt_position) where tabt_position is not null do update set
                  player_id = excluded.player_id, opponent_name = excluded.opponent_name,
                  opponent_ranking = excluded.opponent_ranking, opponent_member = excluded.opponent_member,
                  sets = excluded.sets, won = excluded.won, set_score = excluded.set_score
                """,
                (event_id, pid, opp_name, get(opp, "Ranking"), str(opp_idx) if opp_idx else None,
                 sets, won, int(get(g, "Position") or 0),
                 # TabT gives the sets won per game (3-1), not always the points per set.
                 f"{mine_sets}-{opp_sets}" if mine_sets is not None and opp_sets is not None else None),
            )


def sync_club_tournaments(cur, api, club_code: str, club_id, season, report: Report):
    """Tournament games of the club's players (from their TabT results) become one event per
    tournament and club, and one match per game. Coach reviews stay: rows are matched on TabT keys."""
    cur.execute("select member_number, id from public.player where club_id = %s and member_number is not null", (club_id,))
    players = {str(k): v for k, v in cur.fetchall()}
    events: dict = {}
    seen_keys: dict = {}
    for m in api.results(club_code, season):
        pid = players.get(str(get(m, "UniqueIndex")))
        if not pid:
            continue
        for r in as_list(get(m, "ResultEntries")):
            if str(get(r, "CompetitionType") or "") != "T":
                continue
            name = (get(r, "TournamentName") or "").strip()
            date = get(r, "Date")
            if not name or not date:
                continue
            key = f"T:{date}:{name}"[:200]
            if key not in events:
                cur.execute(
                    """
                    insert into public.event (club_id, kind, name, date, tabt_unique_id, synced_at)
                    values (%s, 'tournament', %s, %s, %s, now())
                    on conflict (tabt_unique_id, club_id) where tabt_unique_id is not null do update set
                      name = excluded.name, synced_at = now()
                    returning id, (xmax = 0)
                    """,
                    (club_id, name, date, key),
                )
                events[key] = cur.fetchone()[0]
                report.tournaments += 1
            event_id = events[key]
            cur.execute("insert into public.event_player (event_id, player_id) values (%s, %s) on conflict do nothing",
                        (event_id, pid))
            serie = (get(r, "TournamentSerieName") or "").strip()
            opp = str(get(r, "UniqueIndex") or "")
            base = f"{get(m, 'UniqueIndex')}|{serie}|{opp}"
            n = seen_keys[(event_id, base)] = seen_keys.get((event_id, base), 0) + 1
            set_for, set_against = get(r, "SetFor"), get(r, "SetAgainst")
            result = str(get(r, "Result") or "")
            won = True if result == "V" else False if result == "D" else None
            opp_name = " ".join(filter(None, [(get(r, "FirstName") or "").strip().title(),
                                               (get(r, "LastName") or "").strip().title()])) or None
            cur.execute(
                """
                insert into public.match (event_id, player_id, opponent_name, opponent_ranking, opponent_member,
                                          won, set_score, serie, tabt_key)
                values (%s, %s, %s, %s, %s, %s, %s, %s, %s)
                on conflict (event_id, tabt_key) where tabt_key is not null do update set
                  opponent_name = excluded.opponent_name, opponent_ranking = excluded.opponent_ranking,
                  won = excluded.won, set_score = excluded.set_score, serie = excluded.serie
                """,
                (event_id, pid, opp_name, get(r, "Ranking"), opp or None, won,
                 f"{set_for}-{set_against}" if set_for is not None and set_against is not None else None,
                 serie or None, f"{base}|{n}"),
            )
            report.tournament_games += 1


def player_name(p) -> str | None:
    return " ".join(filter(None, [(get(p, "FirstName") or "").strip().title(),
                                  (get(p, "LastName") or "").strip().title()])) or None


def sync_club_history(cur, api, club_code: str, club_id, season, seasons_back: int, report: Report):
    """Earlier seasons of one app club, once: the ranking of each member per season and every
    individual result (interclub and tournaments) for the head-to-head."""
    if season is None or seasons_back <= 0:
        return
    cur.execute("select tabt_history_at from public.club where id = %s", (club_id,))
    if cur.fetchone()[0] is not None:
        return
    for s in range(int(season) - seasons_back, int(season)):
        members = api.results(club_code, s)
        idx = [str(get(m, "UniqueIndex")) for m in members if get(m, "UniqueIndex") is not None]
        cur.execute("select member_number, id from public.player where member_number = any(%s)", (idx,))
        players = dict(cur.fetchall())
        rows = []
        for m in members:
            pid = players.get(str(get(m, "UniqueIndex")))
            if not pid:
                continue
            ranking = get(m, "Ranking")
            if ranking:
                cur.execute(
                    "insert into public.player_ranking (player_id, season, ranking, first_seen) "
                    "values (%s, %s, %s, make_date(%s + 1999, 9, 1)) on conflict do nothing",
                    (pid, s, ranking, s),
                )
                report.rankings_new += cur.rowcount
            seen: dict = {}
            for r in as_list(get(m, "ResultEntries")):
                kind = str(get(r, "CompetitionType") or "")
                date = get(r, "Date")
                if kind not in ("C", "T") or not date:
                    continue
                opp = str(get(r, "UniqueIndex") or "") or None
                base = f"{s}|{get(m, 'UniqueIndex')}|{date}|{kind}|{opp}"
                n = seen[base] = seen.get(base, 0) + 1
                result = str(get(r, "Result") or "")
                label = (get(r, "TournamentName") or get(r, "TeamName") or "").strip() or None
                rows.append((pid, s, date, kind, label, opp, player_name(r), get(r, "Ranking"),
                             True if result == "V" else False if result == "D" else None,
                             get(r, "SetFor"), get(r, "SetAgainst"), f"{base}|{n}"))
        if rows:
            # One batch per season instead of one round trip per result.
            cur.executemany(
                """
                insert into public.tabt_result (player_id, season, date, competition, label, opponent_member,
                                                opponent_name, opponent_ranking, won, set_for, set_against, tabt_key)
                values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                on conflict (tabt_key) do nothing
                """,
                rows,
            )
            report.history_results += max(cur.rowcount, 0)
    cur.execute("update public.club set tabt_history_at = now() where id = %s", (club_id,))
    report.history_clubs += 1


def sync_opponents(cur, api, season, club_ids: list, report: Report):
    """For interclub matches of app clubs in the next 3 weeks: who played for the opposing team
    this season, read from the match sheets of the division (one call per division)."""
    cur.execute(
        """
        select id, tabt_division_id, case when is_home then away_team else home_team end
        from public.event
        where kind = 'interclub' and tabt_division_id is not null and club_id = any(%s)
          and date between (now() at time zone 'Europe/Brussels')::date
                       and (now() at time zone 'Europe/Brussels')::date + 21
        """,
        (club_ids,),
    )
    upcoming = cur.fetchall()
    cur.execute(
        "select count(*) from public.event where kind = 'interclub' and club_id = any(%s) and tabt_division_id is null "
        "and date between (now() at time zone 'Europe/Brussels')::date and (now() at time zone 'Europe/Brussels')::date + 21",
        (club_ids,),
    )
    report.upcoming_without_division += cur.fetchone()[0]
    divisions = sorted({d for _, d, _ in upcoming})
    report.upcoming_events += len(upcoming)
    report.upcoming_divisions += len(divisions)
    teams: dict = {}  # (division, team name) -> member -> [name, ranking, appearances]
    for d in divisions:
        try:
            entries = api.division_matches(d, season)
        except Exception as e:  # noqa: BLE001 - next division
            report.errors.append(f"reeks {d}: wedstrijdbladen ophalen mislukt: {e}")
            continue
        report.division_matches += len(entries)
        for e in entries:
            details = first(get(e, "MatchDetails"))
            if not details or not get(details, "DetailsCreated"):
                continue
            report.division_details += 1
            for team_key, side in (("HomeTeam", "HomePlayers"), ("AwayTeam", "AwayPlayers")):
                team = (get(e, team_key) or "").strip()
                roster = teams.setdefault((d, team), {})
                for p in as_list(get(first(get(details, side)), "Players")):
                    idx = get(p, "UniqueIndex")
                    if not idx or get(p, "IsForfeited"):
                        continue
                    entry = roster.setdefault(str(idx), [player_name(p), get(p, "Ranking"), 0, []])
                    entry[2] += 1
                    entry[3].append(str(get(e, "Date") or ""))
    for event_id, d, team in upcoming:
        roster = teams.get((d, (team or "").strip()))
        if roster is None:
            continue
        # The line-up is only known just before the match: the team's last 3 match days
        # tell best who will probably play.
        days = sorted({day for (_, _, _, dates) in roster.values() for day in dates if day}, reverse=True)[:3]
        cur.execute("delete from public.event_opponent where event_id = %s", (event_id,))
        for member, (name, ranking, n, dates) in roster.items():
            recent = sum(1 for day in dates if day in days)
            last = max((day for day in dates if day), default=None)
            cur.execute(
                "insert into public.event_opponent (event_id, member, name, ranking, appearances, recent, last_date) "
                "values (%s, %s, %s, %s, %s, %s, %s)",
                (event_id, member, name, ranking, n, recent, last),
            )
            report.opponent_players += 1
        report.opponent_events += 1


def elo_points(member) -> int | None:
    """ELO points of a member (GetMembers with RankingPointsInformation), None when TabT has none."""
    for p in as_list(get(member, "RankingPointsEntries")):
        if str(get(p, "MethodName") or "").upper() == "ELO":
            try:
                return round(float(str(get(p, "Value")).replace(",", ".")))
            except ValueError:
                return None
    return None


def sync_standings(cur, api, season, club_ids: list, report: Report, only_today: bool = False):
    """Standing of every division a team of an app club plays in this season (one call per division)."""
    cur.execute(
        """
        select distinct tabt_division_id from public.event
        where kind = 'interclub' and tabt_division_id is not null and club_id = any(%s)
          and tabt_unique_id is not null
          and case when %s then date = public.brussels_today()
                   else date between public.brussels_today() - 60 and public.brussels_today() + 60 end
        """,
        (club_ids, only_today),
    )
    for (division,) in cur.fetchall():
        try:
            name, entries = api.division_ranking(division)
        except Exception as e:  # noqa: BLE001 - next division
            if "Ranking system" not in str(e):  # a cup has no standing
                report.errors.append(f"reeks {division}: stand ophalen mislukt: {e}")
            continue
        if not entries:
            continue
        rows = [
            {"pos": get(r, "Position"), "team": (get(r, "Team") or "").strip(), "club": get(r, "TeamClub"),
             "played": get(r, "GamesPlayed"), "won": get(r, "GamesWon"), "lost": get(r, "GamesLost"),
             "draw": get(r, "GamesDraw"), "points": get(r, "Points")}
            for r in entries
        ]
        cur.execute(
            "insert into public.division_standing (division_id, season, name, rows) values (%s, %s, %s, %s) "
            "on conflict (season, division_id) do update set name = excluded.name, rows = excluded.rows, updated_at = now()",
            (division, int(season), name, json.dumps(rows, default=str)),
        )
        report.standings += 1


def fetch_members(wsdl, account, password, pause, codes, workers):
    """GetMembers of many clubs, a few clubs at a time (one TabT client per thread).
    Yields (club code, members, error) in the order the clubs finish."""
    from concurrent.futures import ThreadPoolExecutor, as_completed

    local = threading.local()

    def one(code):
        api = getattr(local, "api", None)
        if api is None:
            api = local.api = TabT(wsdl, account, password, pause)
        last = None
        for attempt in range(3):  # TabT sometimes times out on a busy night
            try:
                return code, api.members(code, extended=bool(account)), None
            except Exception as e:  # noqa: BLE001
                last = e
                time.sleep(2 * (attempt + 1))
        return code, None, last

    with ThreadPoolExecutor(max_workers=max(1, workers)) as pool:
        futures = [pool.submit(one, c) for c in codes]
        for f in as_completed(futures):
            yield f.result()


def save_club_players(cur, club_id, members: dict, season, report: Report):
    """Upsert all players of one club in one statement (one round trip instead of one per player).
    Rows that did not change are not rewritten."""
    idx, firsts, lasts, rankings, births, indexes, statuses = [], [], [], [], [], [], []
    for member_no, entry in members.items():
        m = entry["member"]
        idx.append(str(member_no))
        firsts.append((get(m, "FirstName") or "").strip().title() or "?")
        lasts.append((get(m, "LastName") or "").strip().title() or "?")
        rankings.append(entry["ranking"] or entry["ranking_women"])
        indexes.append(json.dumps(entry["index"]) if entry["index"] else None)
        statuses.append(str(get(m, "Status") or "").strip()[:5] or None)  # A, R, V, D, ...
        birth = get(m, "BirthDate")
        births.append(birth or None)
        if birth:
            report.players_with_birth += 1
    report.player_clubs += 1
    report.players_seen += len(idx)
    if idx:
        # A club that manages its members in its Nextcloud decides itself who is active.
        cur.execute("select public.link_led('player', 'club', %s)", (club_id,))
        led = bool(cur.fetchone()[0])
        cur.execute(
            """
            insert into public.player (club_id, first_name, last_name, member_number, ranking, birth_date, list_index, tabt_status)
            select %s, t.f, t.l, t.m, t.r, t.b, t.i::jsonb, t.s
            from unnest(%s::text[], %s::text[], %s::text[], %s::text[], %s::date[], %s::text[], %s::text[]) as t(f, l, m, r, b, i, s)
            on conflict (member_number) do update set
              club_id = excluded.club_id,
              first_name = excluded.first_name,
              last_name = excluded.last_name,
              ranking = excluded.ranking,
              birth_date = coalesce(excluded.birth_date, public.player.birth_date),
              list_index = excluded.list_index,
              tabt_status = excluded.tabt_status,
              active = case when %s and public.player.club_id = excluded.club_id then public.player.active else true end
            where (public.player.club_id, public.player.first_name, public.player.last_name,
                   public.player.ranking, public.player.birth_date, public.player.active, public.player.list_index, public.player.tabt_status)
              is distinct from
                  (excluded.club_id, excluded.first_name, excluded.last_name,
                   excluded.ranking, coalesce(excluded.birth_date, public.player.birth_date),
                   case when %s and public.player.club_id = excluded.club_id then public.player.active else true end,
                   excluded.list_index, excluded.tabt_status)
            returning (xmax = 0)
            """,
            (club_id, firsts, lasts, idx, rankings, births, indexes, statuses, led, led),
        )
        for (inserted,) in cur.fetchall():
            if inserted:
                report.players_new += 1
            else:
                report.players_updated += 1
        if season is not None:
            cur.execute(
                "insert into public.player_ranking (player_id, season, ranking) "
                "select id, %s, ranking from public.player where member_number = any(%s) and ranking is not null "
                "on conflict do nothing",
                (int(season), idx),
            )
            report.rankings_new += cur.rowcount
        # ELO points, only for clubs that use the app and only when they changed.
        points = [(m, e["points"]) for m, e in members.items() if e.get("points") is not None]
        cur.execute(
            """
            insert into public.player_points (player_id, points)
            select p.id, t.pts
            from unnest(%s::text[], %s::int[]) as t(m, pts)
            join public.player p on p.member_number = t.m and p.club_id = %s
            left join lateral (select x.points from public.player_points x where x.player_id = p.id
                               order by x.measured_on desc limit 1) last on true
            where last.points is distinct from t.pts
              and (exists (select 1 from public.role_assignment ra where ra.club_id = p.club_id)
                   or exists (select 1 from public.player u where u.club_id = p.club_id and u.user_id is not null))
            on conflict (player_id, measured_on) do update set points = excluded.points
            """,
            ([str(m) for m, _ in points], [v for _, v in points], club_id),
        )
        report.points_new += cur.rowcount
    if idx:
        # Who is no longer on a list of the club has no index there either.
        cur.execute("update public.player set list_index = null where club_id = %s and list_index is not null "
                    "and not (member_number = any(%s))", (club_id, idx))
    cur.execute(
        "select count(*) from public.player where club_id = %s and member_number is not null "
        "and active and not (member_number = any(%s))",
        (club_id, idx),
    )
    report.players_not_listed += cur.fetchone()[0]


def stored_credentials(conn):
    """TabT login set by an admin in the app: account in app_setting, password in Supabase Vault."""
    try:
        with conn.cursor() as cur:
            cur.execute("select value from public.app_setting where key = 'tabt_account'")
            row = cur.fetchone()
            account = row[0] if row else None
            cur.execute("select decrypted_secret from vault.decrypted_secrets where name = 'tabt_password'")
            row = cur.fetchone()
            password = row[0] if row else None
        conn.commit()
        return account, password
    except Exception:  # noqa: BLE001 - no settings table or no vault: run without a login
        conn.rollback()
        return None, None


def run(args) -> Report:
    import psycopg

    report = Report()
    feds = ["VTTL", "AFTT"] if args.federation == "both" else [args.federation]
    account = os.environ.get("TABT_ACCOUNT") or None
    password = os.environ.get("TABT_PASSWORD") or None

    with psycopg.connect(args.database_url, autocommit=False) as conn:
        cur = conn.cursor()

        def checkpoint():
            """Save what is done so far, so a run that is stopped halfway still keeps it.
            A dry run keeps everything in one transaction and rolls it back at the end."""
            if not args.dry_run:
                conn.commit()

        if not (account and password):
            account, password = stored_credentials(conn)
        report.with_credentials = bool(account and password)
        cur.execute("select code, id from public.province")
        provinces = dict(cur.fetchall())
        cur.execute("select tabt_code, id, name, province_id from public.club where tabt_code is not null")
        clubs = {row[0]: row[1:] for row in cur.fetchall()}

        seen_codes: set[str] = set()
        done_player_clubs: set[str] = set()
        for fed in feds:
            wsdl = (args.vttl_wsdl if fed == "VTTL" else args.aftt_wsdl) or ENDPOINTS[fed]
            try:
                api = TabT(wsdl, account, password, args.pause)
                tabt_clubs = [c for c in api.clubs() if own_wing(c, fed)]
            except Exception as e:  # noqa: BLE001 - report and continue with the other federation
                report.errors.append(f"{fed}: clubs ophalen mislukt: {e}")
                continue

            for c in tabt_clubs:
                code = str(get(c, "UniqueIndex") or "").strip().upper()
                if not code or code in seen_codes:
                    continue  # both federations can list the same club
                seen_codes.add(code)
                report.clubs_seen += 1
                name = (get(c, "LongName") or get(c, "Name") or code).strip()
                category = html.unescape(str(get(c, "CategoryName") or "?"))
                prov_code = province_for(code, category, fed)
                key = (category, prov_code or "-")
                report.categories[key] = report.categories.get(key, 0) + 1
                if not prov_code or prov_code not in provinces:
                    report.clubs_unmatched.append(f"{code} ({get(c, 'CategoryName')})")
                    continue
                prov_id = provinces[prov_code]
                if code in clubs:
                    club_id, old_name, old_prov = clubs[code]
                    if old_name != name or old_prov != prov_id:
                        cur.execute("update public.club set name = %s, province_id = %s where id = %s",
                                    (name, prov_id, club_id))
                        report.clubs_updated += 1
                else:
                    # The VTTL and AFTT jobs run at the same time and can both meet a new club.
                    cur.execute("insert into public.club (province_id, tabt_code, name) values (%s, %s, %s) "
                                "on conflict (tabt_code) do nothing returning id",
                                (prov_id, code, name))
                    row = cur.fetchone()
                    if row is None:
                        cur.execute("select id from public.club where tabt_code = %s", (code,))
                        row = cur.fetchone()
                    else:
                        report.clubs_new += 1
                    clubs[code] = (row[0], name, prov_id)
            checkpoint()
            log(f"{fed}: {len(tabt_clubs)} clubs bijgewerkt")

            if args.matches != "none":
                codes = [str(get(c, "UniqueIndex") or "").strip().upper() for c in tabt_clubs]
                # Clubs that use the app: someone has a role there, or one of its players
                # (or a parent of one) is logged in to the app, or a player is in a selection.
                cur.execute(
                    "select c.tabt_code, c.id from public.club c where c.tabt_code = any(%s) and ("
                    " exists (select 1 from public.role_assignment ra where ra.club_id = c.id)"
                    " or exists (select 1 from public.player p where p.club_id = c.id and p.user_id is not null)"
                    " or exists (select 1 from public.player p join public.parent_child pc on pc.player_id = p.id"
                    "            where p.club_id = c.id)"
                    # clubs of players in a provincial or wing selection, so their trainers
                    # can follow those players' matches on the LIVE screen
                    " or exists (select 1 from public.player p join public.group_member gm on gm.player_id = p.id"
                    "            join public.training_group tg on tg.id = gm.group_id"
                    "            join public.season s on s.id = tg.season_id and s.is_current"
                    "            where p.club_id = c.id and (tg.province_id is not null or tg.wing_id is not null)"
                    "              and public.in_range(gm.valid_from, gm.valid_to)))",
                    (list(dict.fromkeys(codes)),),
                )
                match_clubs = cur.fetchall()
                if args.matches == "today":
                    # Quick check during match days (workflow "TabT uitslagen vandaag"): only the
                    # clubs whose match of today has started.
                    # Nico: start checking from the start hour. Keep checking after a first score: clubs can
                    # enter the match sheet during the match, so the score in TabT can still change.
                    cur.execute("select distinct club_id from public.event where kind = 'interclub'"
                                " and date = public.brussels_today()"
                                " and (start_time is null or start_time <= (now() at time zone 'Europe/Brussels')::time)")
                    playing = {r[0] for r in cur.fetchall()}
                    cur.execute("select public.brussels_today()::text")
                    today = cur.fetchone()[0]
                    match_clubs = [m for m in match_clubs if m[1] in playing]
                if args.clubs:
                    wanted = {c.strip().upper() for c in args.clubs.split(",")}
                    match_clubs = [m for m in match_clubs if m[0] in wanted]
                season = api.current_season()
                log(f"{fed}: wedstrijden van {len(match_clubs)} clubs ophalen")
                # First the interclub matches of every club (what LIVE and the calendar need),
                # then the opponents of the coming weeks, then the slower tournament results
                # and earlier seasons. Every club is saved as soon as it is done.
                for code, club_id in match_clubs:
                    try:
                        cur.execute("savepoint club_matches")
                        sync_club_matches(cur, api, code, club_id, season, report.with_credentials, report,
                                          today if args.matches == "today" else None)
                        cur.execute("release savepoint club_matches")
                    except Exception as e:  # noqa: BLE001 - report and continue with the next club
                        cur.execute("rollback to savepoint club_matches")
                        report.errors.append(f"{code}: wedstrijden ophalen mislukt: {e}")
                    checkpoint()
                    log(f"{fed}: {code} wedstrijden klaar ({report.team_matches} in totaal)")
                try:
                    cur.execute("savepoint standings")
                    sync_standings(cur, api, season, [c for _, c in match_clubs], report, args.matches == "today")
                    cur.execute("release savepoint standings")
                except Exception as e:  # noqa: BLE001
                    cur.execute("rollback to savepoint standings")
                    report.errors.append(f"standen ophalen mislukt: {e}")
                checkpoint()
                log(f"{fed}: standen klaar ({report.standings} reeksen)")
                if args.matches == "today":
                    continue
                try:
                    cur.execute("savepoint opponents")
                    sync_opponents(cur, api, season, [c for _, c in match_clubs], report)
                    cur.execute("release savepoint opponents")
                except Exception as e:  # noqa: BLE001
                    cur.execute("rollback to savepoint opponents")
                    report.errors.append(f"tegenploegen ophalen mislukt: {e}")
                checkpoint()
                log(f"{fed}: tegenploegen klaar")
                for code, club_id in match_clubs:
                    try:
                        cur.execute("savepoint club_tournaments")
                        sync_club_tournaments(cur, api, code, club_id, season, report)
                        cur.execute("release savepoint club_tournaments")
                    except Exception as e:  # noqa: BLE001 - report and continue with the next club
                        cur.execute("rollback to savepoint club_tournaments")
                        report.errors.append(f"{code}: tornooien ophalen mislukt: {e}")
                    checkpoint()
                    try:
                        cur.execute("savepoint club_history")
                        sync_club_history(cur, api, code, club_id, season, args.history_seasons, report)
                        cur.execute("release savepoint club_history")
                    except Exception as e:  # noqa: BLE001 - report and try again next night
                        cur.execute("rollback to savepoint club_history")
                        report.errors.append(f"{code}: vorige seizoenen ophalen mislukt: {e}")
                    checkpoint()
                    log(f"{fed}: {code} tornooien en vorige seizoenen klaar ({report.tournament_games} tornooipartijen)")

            if args.players == "none":
                continue

            fed_codes = [str(get(c, "UniqueIndex") or "").strip().upper() for c in tabt_clubs]
            fed_codes = [c for c in dict.fromkeys(fed_codes) if c in clubs and c not in done_player_clubs]
            if args.players == "app_clubs":
                cur.execute(
                    "select c.tabt_code from public.club c where c.tabt_code = any(%s) "
                    "and exists (select 1 from public.role_assignment ra where ra.club_id = c.id)",
                    (fed_codes,),
                )
                fed_codes = [r[0] for r in cur.fetchall()]
            if args.clubs:
                wanted = {c.strip().upper() for c in args.clubs.split(",")}
                fed_codes = [c for c in fed_codes if c in wanted]

            player_season = api.current_season()
            log(f"{fed}: spelers van {len(fed_codes)} clubs ophalen ({args.workers} tegelijk)")
            started = time.monotonic()
            for n, (code, members, error) in enumerate(
                    fetch_members(wsdl, account, password, args.pause, fed_codes, args.workers), 1):
                if error is not None:
                    report.errors.append(f"{code}: spelers ophalen mislukt: {error}")
                else:
                    try:
                        cur.execute("savepoint club_players")
                        save_club_players(cur, clubs[code][0], members, player_season, report)
                        cur.execute("release savepoint club_players")
                        done_player_clubs.add(code)
                    except Exception as e:  # noqa: BLE001 - report and continue with the next club
                        cur.execute("rollback to savepoint club_players")
                        report.errors.append(f"{code}: spelers bewaren mislukt: {e}")
                    checkpoint()
                if n % 25 == 0 or n == len(fed_codes):
                    log(f"{fed}: {n}/{len(fed_codes)} clubs, {report.players_seen} spelers, "
                        f"{time.monotonic() - started:.0f} s")

        if args.dry_run:
            conn.rollback()
        else:
            conn.commit()
    return report


def main(argv=None) -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--database-url", default=os.environ.get("DATABASE_URL"))
    p.add_argument("--federation", choices=["VTTL", "AFTT", "both"], default="both")
    p.add_argument("--players", choices=["none", "app_clubs", "all"], default="all",
                   help="Players of no clubs, of clubs that use the app, or of all clubs (default)")
    p.add_argument("--matches", choices=["none", "app_clubs", "today"], default="app_clubs",
                   help="Interclub matches (with individual results) of clubs that use the app (default), or none")
    p.add_argument("--history-seasons", type=int, default=3,
                   help="Earlier seasons fetched once per app club (rankings + results for head-to-head); 0 = none")
    p.add_argument("--clubs", help="Only these club codes, comma separated (e.g. L029,A123)")
    p.add_argument("--vttl-wsdl", help=f"Default {ENDPOINTS['VTTL']}")
    p.add_argument("--aftt-wsdl", help=f"Default {ENDPOINTS['AFTT']}")
    p.add_argument("--pause", type=float, default=0.3, help="Seconds between API calls (be gentle)")
    p.add_argument("--workers", type=int, default=4,
                   help="Clubs whose players are fetched at the same time (default 4)")
    p.add_argument("--dry-run", action="store_true", help="Fetch and compare, but save nothing")
    p.add_argument("--report", help="Write the Markdown report to this file")
    args = p.parse_args(argv)
    if not args.database_url:
        p.error("--database-url or DATABASE_URL is required")

    report = run(args)
    text = report.markdown(args.dry_run)
    print(text)
    if args.report:
        with open(args.report, "a", encoding="utf-8") as f:
            f.write(text)
    # Fail the run only if nothing at all could be fetched.
    return 1 if report.errors and report.clubs_seen == 0 else 0


if __name__ == "__main__":
    sys.exit(main())
