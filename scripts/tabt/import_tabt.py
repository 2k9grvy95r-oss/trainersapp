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
import os
import re
import sys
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
    players_new: int = 0
    players_updated: int = 0
    players_not_listed: int = 0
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
            f"| Nieuwe spelers | {self.players_new} |",
            f"| Bijgewerkte spelers | {self.players_updated} |",
            f"| Spelers in de app die niet meer in TabT staan | {self.players_not_listed} |",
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


class TabT:
    def __init__(self, wsdl: str, account: str | None, password: str | None, pause: float):
        from zeep import Client, Settings  # imported here so --help works without zeep

        self.client = Client(wsdl, settings=Settings(strict=False, xml_huge_tree=True))
        self.credentials = {"Account": account, "Password": password} if account and password else None
        self.pause = pause
        self._women: list[int] | None = None

    def call(self, name: str, **params):
        if self.credentials:
            params["Credentials"] = self.credentials
        result = getattr(self.client.service, name)(**params)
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
                    if re.search(r"dam|wom|fem|vrouw|lad", label) and get(c, "UniqueIndex") is not None:
                        self._women.append(int(get(c, "UniqueIndex")))
            except Exception:  # noqa: BLE001 - men only if the categories cannot be read
                pass
        return self._women

    def members(self, club: str, extended: bool):
        found = {}
        # Default category (men / general list), then the women's list(s).
        lists = [None] + self.women_categories()
        for category in lists:
            params = {"Club": club, "ExtendedInformation": extended}
            if category is not None:
                params["PlayerCategory"] = category
            res = self.call("GetMembers", **params)
            for m in as_list(get(res, "MemberEntries")):
                idx = get(m, "UniqueIndex")
                if idx is None:
                    continue
                entry = found.setdefault(str(idx), {"member": m, "ranking": None, "ranking_women": None})
                if category is None:
                    entry["ranking"] = get(m, "Ranking")
                else:
                    entry["ranking_women"] = get(m, "Ranking")
        return found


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
                tabt_clubs = api.clubs()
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
                    cur.execute("insert into public.club (province_id, tabt_code, name) values (%s, %s, %s) returning id",
                                (prov_id, code, name))
                    clubs[code] = (cur.fetchone()[0], name, prov_id)
                    report.clubs_new += 1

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

            for code in fed_codes:
                club_id = clubs[code][0]
                try:
                    members = api.members(code, extended=bool(account))
                except Exception as e:  # noqa: BLE001
                    report.errors.append(f"{code}: spelers ophalen mislukt: {e}")
                    continue
                done_player_clubs.add(code)
                report.player_clubs += 1
                report.players_seen += len(members)
                for idx, entry in members.items():
                    m = entry["member"]
                    first = (get(m, "FirstName") or "").strip().title() or "?"
                    last = (get(m, "LastName") or "").strip().title() or "?"
                    ranking = entry["ranking"] or entry["ranking_women"]
                    birth = get(m, "BirthDate")
                    cur.execute(
                        """
                        insert into public.player (club_id, first_name, last_name, member_number, ranking, birth_date)
                        values (%s, %s, %s, %s, %s, %s)
                        on conflict (member_number) do update set
                          club_id = excluded.club_id,
                          first_name = excluded.first_name,
                          last_name = excluded.last_name,
                          ranking = excluded.ranking,
                          birth_date = coalesce(excluded.birth_date, public.player.birth_date),
                          active = true
                        returning (xmax = 0)
                        """,
                        (club_id, first, last, idx, ranking, birth),
                    )
                    inserted = cur.fetchone()[0]
                    if inserted:
                        report.players_new += 1
                    else:
                        report.players_updated += 1
                cur.execute(
                    "select count(*) from public.player where club_id = %s and member_number is not null "
                    "and active and not (member_number = any(%s))",
                    (club_id, list(members.keys())),
                )
                report.players_not_listed += cur.fetchone()[0]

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
    p.add_argument("--clubs", help="Only these club codes, comma separated (e.g. L029,A123)")
    p.add_argument("--vttl-wsdl", help=f"Default {ENDPOINTS['VTTL']}")
    p.add_argument("--aftt-wsdl", help=f"Default {ENDPOINTS['AFTT']}")
    p.add_argument("--pause", type=float, default=0.3, help="Seconds between API calls (be gentle)")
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
