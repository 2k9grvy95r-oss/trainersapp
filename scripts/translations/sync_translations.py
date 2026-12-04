"""Copy the standard texts in messages/{nl,fr,en}.json into the translation table.

Texts an admin changed in the app are kept. Run by the workflows "Database bijwerken"
and "Vertalingen bijwerken"; locally:
    python -I scripts/translations/sync_translations.py --database-url postgresql://...
"""

import argparse
import json
import os
import pathlib
import sys

import psycopg

LOCALES = ("nl", "fr", "en")


def flatten(node, prefix=""):
    """{"a": {"b": "x"}, "l": ["y"]} -> {"a.b": "x", "l.0": "y"}"""
    items = node.items() if isinstance(node, dict) else enumerate(node)
    for k, v in items:
        key = f"{prefix}{k}"
        if isinstance(v, (dict, list)):
            yield from flatten(v, key + ".")
        else:
            yield key, v


def load(messages_dir: pathlib.Path) -> dict:
    texts: dict[str, dict[str, str]] = {}
    for locale in LOCALES:
        data = json.loads((messages_dir / f"{locale}.json").read_text(encoding="utf-8"))
        for key, value in flatten(data):
            texts.setdefault(key, {})[locale] = str(value)
    return texts


def main() -> int:
    root = pathlib.Path(__file__).resolve().parents[2]
    parser = argparse.ArgumentParser()
    parser.add_argument("--database-url", default=os.environ.get("SUPABASE_DB_URL") or os.environ.get("DATABASE_URL"))
    parser.add_argument("--messages", default=str(root / "messages"))
    args = parser.parse_args()
    if not args.database_url:
        print("Set --database-url or SUPABASE_DB_URL", file=sys.stderr)
        return 2
    texts = load(pathlib.Path(args.messages))
    with psycopg.connect(args.database_url, prepare_threshold=None) as conn:
        result = conn.execute("select public.sync_translations(%s::jsonb)", (json.dumps(texts),)).fetchone()[0]
    print(f"Vertalingen: {len(texts)} teksten; nieuw {result['added']}, bijgewerkt {result['changed']}, verwijderd {result['removed']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
