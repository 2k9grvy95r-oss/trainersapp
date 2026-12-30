#!/usr/bin/env python3
"""Packs the exercise cards for the Club app in Nextcloud: one zip with cards.json and the drawings.

  python import_exercises.py data/oefenkaarten.xlsx --out build/import --parse-only
  python pack_for_nextcloud.py build/import nextcloud/ttcclub/data/oefenkaarten.zip
"""
import io
import json
import sys
import zipfile
from pathlib import Path

from PIL import Image

FIELDS = {"card_type": "t", "attack_defense": "a", "form": "f", "regularity": "r", "serves": "s", "repeat_from": "b",
          "instruction": "i", "remarks": "m", "drawing_path": "d", "title": "h"}
ZIP_DATE = (2026, 1, 1, 0, 0, 0)  # always the same bytes for the same cards


def card(ex: dict, base: dict | None) -> dict:
    """Without what is empty, and of a variant without what is the same as on its card."""
    out = {"k": f"{ex['number']}{ex['variant'] or ''}" if ex["number"] else ex["title"], "p": ex["ball_paths_text"]}
    if ex["variant"]:
        out["w"] = ex["variation_text"]
    for name, short in FIELDS.items():
        value = ex[name]
        if name == "drawing_path" and value:
            value = Path(value).stem
        if base is None and value not in (None, []):
            out[short] = value
        elif base is not None and ex[name] != base[name]:
            out[short] = value
    return out


def drawing(path: Path) -> bytes:
    image = Image.open(path).convert("L")
    if image.width > 760:
        image = image.resize((760, round(image.height * 760 / image.width)), Image.LANCZOS)
    out = io.BytesIO()
    image.quantize(12).convert("RGB").save(out, "WEBP", lossless=True, quality=100, method=5)
    return out.getvalue()


def main() -> None:
    source, target = Path(sys.argv[1]), Path(sys.argv[2])
    exercises = json.loads((source / "exercises.json").read_text(encoding="utf-8"))
    bases = {e["number"]: e for e in exercises if not e["variant"]}
    cards = [card(e, bases[e["number"]] if e["variant"] else None) for e in exercises]
    target.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(target, "w") as z:
        z.writestr(zipfile.ZipInfo("cards.json", ZIP_DATE), json.dumps(cards, ensure_ascii=False, separators=(",", ":")), zipfile.ZIP_DEFLATED)
        for name in sorted({c["d"] for c in cards if c.get("d")}):
            cropped = source / "drawings" / "crop" / f"{name}.webp"
            z.writestr(zipfile.ZipInfo(f"{name}.webp", ZIP_DATE), drawing(cropped if cropped.exists() else source / "drawings" / f"{name}.webp"))
    print(f"{len(cards)} kaarten, {target.stat().st_size / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
