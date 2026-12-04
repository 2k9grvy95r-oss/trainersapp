"""Translate the shared exercise cards from Dutch to French and English, once.

Uses the Claude Message Batches API (half price; most batches finish within an hour).
Only cards without a translation in that language are sent, so running it again later
only translates new cards. Results are stored with status 'machine'; trainers then mark
them as reviewed in the app.

Usage (normally via the GitHub workflow "Oefeningen vertalen"):
  ANTHROPIC_API_KEY=... SUPABASE_DB_URL=... python -I translate_exercises.py [--limit N] [--dry-run]
  python -I translate_exercises.py --batch msgbatch_...   # pick up an earlier batch
Never commit keys.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time

FIELDS = ["title", "instruction", "ball_paths_text", "repeat_from", "variation_text", "remarks"]
LOCALES = {"fr": "French (as used by table tennis clubs in Wallonia and Brussels)", "en": "English"}
MODEL = "claude-opus-5-5"

SYSTEM = """You translate exercise cards for table tennis training from Dutch (Flemish) into {language}.
Rules:
- Translate every field you get and return exactly the same keys. Keep empty fields empty.
- Use the usual table tennis terms of that language (e.g. FR: coup droit, revers, topspin, poussette, bloc, service, remise, flip, jeu de jambes; EN: forehand, backhand, topspin, push, block, serve, receive, flick, footwork).
- Keep codes, numbers, abbreviations, arrows, symbols and line breaks exactly as they are (for example VH/RH placement codes, "1x", "2-3", "→", "AP 1").
- Do not explain, add or leave out anything."""

SCHEMA = {
    "type": "object",
    "properties": {f: {"type": "string"} for f in FIELDS},
    "required": FIELDS,
    "additionalProperties": False,
}


def load_cards(cur, locale: str, limit: int | None):
    cur.execute(
        """select e.id::text, """ + ", ".join(f"coalesce(e.{f}, '')" for f in FIELDS) + """
           from public.exercise e
           where e.owner_id is null and e.active
             and not exists (select 1 from public.exercise_translation t where t.exercise_id = e.id and t.locale = %s)
           order by e.number nulls first, e.variant nulls first"""
        + (" limit %s" if limit else ""),
        (locale, limit) if limit else (locale,),
    )
    for row in cur.fetchall():
        yield row[0], dict(zip(FIELDS, row[1:]))


def build_requests(cur, limit: int | None):
    from anthropic.types.message_create_params import MessageCreateParamsNonStreaming
    from anthropic.types.messages.batch_create_params import Request

    requests = []
    for locale, language in LOCALES.items():
        system = [{"type": "text", "text": SYSTEM.format(language=language), "cache_control": {"type": "ephemeral"}}]
        for exercise_id, card in load_cards(cur, locale, limit):
            if not any(card.values()):
                continue
            requests.append(
                Request(
                    custom_id=f"{exercise_id}_{locale}",
                    params=MessageCreateParamsNonStreaming(
                        model=MODEL,
                        max_tokens=8000,
                        output_config={"effort": "low", "format": {"type": "json_schema", "schema": SCHEMA}},
                        system=system,
                        messages=[{"role": "user", "content": json.dumps(card, ensure_ascii=False)}],
                    ),
                )
            )
    return requests


def store_results(client, batch_id: str, conn) -> tuple[int, int]:
    ok = failed = 0
    with conn.cursor() as cur:
        for result in client.messages.batches.results(batch_id):
            exercise_id, locale = result.custom_id.rsplit("_", 1)
            if result.result.type != "succeeded" or result.result.message.stop_reason != "end_turn":
                failed += 1
                continue
            text = next((b.text for b in result.result.message.content if b.type == "text"), "")
            try:
                data = json.loads(text)
            except json.JSONDecodeError:
                failed += 1
                continue
            values = [(data.get(f) or "").strip() or None for f in FIELDS]
            cur.execute(
                """insert into public.exercise_translation (exercise_id, locale, """ + ", ".join(FIELDS) + """, status, updated_at)
                   values (%s, %s, """ + ", ".join(["%s"] * len(FIELDS)) + """, 'machine', now())
                   on conflict (exercise_id, locale) do nothing""",
                (exercise_id, locale, *values),
            )
            ok += 1
    conn.commit()
    return ok, failed


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--database-url", default=os.environ.get("SUPABASE_DB_URL"))
    parser.add_argument("--limit", type=int, help="at most N cards per language (for a trial run)")
    parser.add_argument("--batch", help="collect the results of an earlier batch")
    parser.add_argument("--dry-run", action="store_true", help="only count what would be sent")
    args = parser.parse_args()
    if not args.database_url:
        print("SUPABASE_DB_URL is missing", file=sys.stderr)
        return 2

    import anthropic
    import psycopg

    with psycopg.connect(args.database_url) as conn:
        batch_id = args.batch
        if not batch_id:
            with conn.cursor() as cur:
                requests = build_requests(cur, args.limit)
            chars = sum(len(r["params"]["messages"][0]["content"]) for r in requests)
            print(f"{len(requests)} translations to make ({chars} characters of Dutch).")
            if args.dry_run or not requests:
                return 0
            client = anthropic.Anthropic()
            batch = client.messages.batches.create(requests=requests)
            batch_id = batch.id
            print(f"Batch {batch_id} sent.")
        client = anthropic.Anthropic()
        deadline = time.time() + 5.5 * 3600
        while True:
            batch = client.messages.batches.retrieve(batch_id)
            if batch.processing_status == "ended":
                break
            if time.time() > deadline:
                print(f"Not finished yet. Run again later with --batch {batch_id}")
                return 1
            print(f"Waiting... {batch.request_counts.processing} still in progress")
            time.sleep(60)
        ok, failed = store_results(client, batch_id, conn)
        print(f"Stored {ok} translations; {failed} failed (run again to retry those).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
