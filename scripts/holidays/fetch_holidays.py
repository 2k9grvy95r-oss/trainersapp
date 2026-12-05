"""Fetch Belgian public holidays and school holidays (per community) from
openholidaysapi.org and store them with public.import_holidays().

    SUPABASE_DB_URL=... python -I scripts/holidays/fetch_holidays.py
"""
import datetime as dt
import json
import os
import sys
import urllib.request

import psycopg

API = "https://openholidaysapi.org"


def get(kind: str, start: str, end: str) -> list:
    url = f"{API}/{kind}?countryIsoCode=BE&validFrom={start}&validTo={end}"
    req = urllib.request.Request(url, headers={"accept": "application/json", "user-agent": "trainersapp-holidays"})
    with urllib.request.urlopen(req, timeout=60) as res:
        return json.load(res)


def main() -> int:
    db = os.environ.get("SUPABASE_DB_URL") or os.environ.get("DATABASE_URL")
    if not db:
        print("SUPABASE_DB_URL is not set", file=sys.stderr)
        return 1
    year = dt.date.today().year - 1
    start, end = f"{year}-09-01", f"{year + 3}-08-31"  # the API allows at most 3 years
    public = get("PublicHolidays", start, end)
    school = get("SchoolHolidays", start, end)
    with psycopg.connect(db) as conn:
        n = conn.execute(
            "select public.import_holidays(%s::jsonb, %s::jsonb, %s::date, %s::date)",
            (json.dumps(public), json.dumps(school), start, end),
        ).fetchone()[0]
    print(f"Vakanties en feestdagen {start} tot {end}: {n} opgeslagen "
          f"({len(public)} feestdagen, {len(school)} schoolvakanties).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
