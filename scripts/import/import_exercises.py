#!/usr/bin/env python3
"""Import the exercise cards from the Excel file into the database.

Reads sheet "Oefenkaarten" (one row per card) and sheet "Tekeningen" (one
embedded drawing per card), and produces:

  * one base exercise per card (608),
  * one extra exercise per variation a-d (940), with its own ball paths in
    which the strokes from the variation replace the original ones,
  * parsed ball paths ("1. A: lange opslag -> VH van B" = step 1, player A,
    stroke, direction); lines that do not fit stay as free text,
  * one warm-up program per "AP n" row (card type warm-up, no ball paths,
    kept by its title "AP n"; drawings on several sheets are stacked),
  * every drawing converted to WebP.

Usage:
  python import_exercises.py data/oefenkaarten.xlsx --out build/import
      Parse only; writes exercises.json, drawings/*.webp and report.txt.
  ... --database-url "$SUPABASE_DB_URL"
      Also upserts into PostgreSQL (safe to run again: updates on card number).
  ... --supabase-url "$SUPABASE_URL" --service-role-key "$SUPABASE_SERVICE_ROLE_KEY"
      Also uploads the drawings to the storage bucket "drawings".
  ... --only-new
      Only add cards that are not in the database yet; existing cards (and any
      changes made to them in the app) are left alone.

Secrets are read from the command line or the environment variables
SUPABASE_DB_URL, SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. Never commit them.
"""
from __future__ import annotations

import argparse
import copy
import io
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import asdict, dataclass, field
from pathlib import Path

import openpyxl
from PIL import Image

SHEET_CARDS = "Oefenkaarten"
SHEET_DRAWINGS = "Tekeningen"

CARD_TYPES = {"Controle": "control", "Voetenwerk": "footwork", "Tactisch": "tactical", "Opwarming": "warmup"}
WARMUP_RE = re.compile(r"^\s*AP\s*(\d+)\s*$", re.I)
ATTACK_DEFENSE = {"Aanval": "attack", "Verdediging": "defense"}
FORMS = {"enkelvoudig": "single", "gecombineerd": "combined"}
REGULARITY = {"regelmatig": "regular", "onregelmatig": "irregular"}
SERVES = {
    "korte opslag": "short",
    "lange opslag": "long",
    "lange opslag (onderspin)": "long_backspin",
    "lange opslag (overspin)": "long_topspin",
}

STEP_RE = re.compile(r"^\s*(\d+)\.\s*(?:([AB]):\s*)?(.+?)\s*(?:→\s*(.+?))?\s*$")
SECTION_RE = re.compile(r"^\s*Variant\s+(I{1,3}|IV)\s*:\s*$")
VARIATION_PART_RE = re.compile(r"^(?:(I{1,3}|IV)\s+)?(\d+(?:\s*(?:en|,)\s*\d+)*):\s*(.+)$")
REPEAT_STEP_RE = re.compile(r"balweg\s+(\d+)")


@dataclass
class BallPath:
    position: int
    raw: str
    section: str | None = None
    step: int | None = None
    player: str | None = None
    stroke: str | None = None
    direction: str | None = None
    parsed: bool = True


@dataclass
class Exercise:
    number: int | None
    variant: str | None
    card_type: str
    attack_defense: str | None
    form: str | None
    regularity: str | None
    serves: list[str]
    ball_paths_text: str | None
    repeat_from: str | None
    repeat_from_step: int | None
    instruction: str | None
    variation_text: str | None
    remarks: str | None
    level: int | None
    duration_min: int | None
    theme_text: str | None
    drawing_path: str | None
    ball_paths: list[BallPath] = field(default_factory=list)
    title: str | None = None  # "AP 1" for warm-up programs (no card number)

    @property
    def key(self) -> str:
        return self.title if self.number is None else f"{self.number}{self.variant or ''}"


def card_key(value) -> int | str | None:
    """Card number (int) or warm-up label ("AP 1") from a cell value."""
    if isinstance(value, (int, float)):
        return int(value)
    m = WARMUP_RE.match(str(value or ""))
    return f"AP {int(m.group(1))}" if m else None


def clean(value) -> str | None:
    if value is None:
        return None
    text = str(value).strip()
    return text or None


def parse_serves(value: str | None, report: list[str], number: int) -> list[str]:
    if not value:
        return []
    serves = []
    for part in value.split(" of "):
        part = part.strip()
        if part in SERVES:
            serves.append(SERVES[part])
        else:
            report.append(f"kaart {number}: onbekende opslag '{part}'")
    return serves


def parse_ball_paths(text: str | None) -> list[BallPath]:
    if not text:
        return []
    paths: list[BallPath] = []
    section = None
    for line in text.split("\n"):
        if not line.strip():
            continue
        m = SECTION_RE.match(line)
        if m:
            section = m.group(1)
            continue
        m = STEP_RE.match(line)
        if m:
            paths.append(BallPath(
                position=len(paths) + 1,
                raw=line.strip(),
                section=section,
                step=int(m.group(1)),
                player=m.group(2),
                stroke=m.group(3),
                direction=m.group(4),
            ))
        else:
            paths.append(BallPath(position=len(paths) + 1, raw=line.strip(), section=section, parsed=False))
    return paths


def rebuild_raw(bp: BallPath) -> str:
    text = f"{bp.step}. "
    if bp.player:
        text += f"{bp.player}: "
    text += bp.stroke or ""
    if bp.direction:
        text += f" → {bp.direction}"
    return text


def apply_variation(base: list[BallPath], variation: str) -> tuple[list[BallPath], list[str]]:
    """Copy the ball paths and replace strokes per the variation text.

    "3: voorhand topspin · 4: rughand block" replaces the stroke of steps 3 and 4.
    "9 en 11: ..." applies to several steps; "I 3: ..." only within Variant I.
    Returns the new paths and the parts that could not be applied.
    """
    paths = copy.deepcopy(base)
    unapplied: list[str] = []
    for part in variation.split(" · "):
        part = part.strip()
        m = VARIATION_PART_RE.match(part)
        if not m:
            unapplied.append(part)
            continue
        section, steps_text, stroke = m.group(1), m.group(2), m.group(3).strip()
        steps = [int(s) for s in re.findall(r"\d+", steps_text)]
        for step in steps:
            hits = [p for p in paths if p.parsed and p.step == step and (section is None or p.section == section)]
            if not hits:
                unapplied.append(part)
                continue
            for p in hits:
                p.stroke = stroke
                p.raw = rebuild_raw(p)
    return paths, unapplied


# --- Drawing only (for the exercise bank list): no card number, title or variations table ---

CROP_INK = 0.004  # share of dark pixels for a row to count as "has ink"


def _crop_rows(g, thr):
    # Leave out the dotted frame at the left and right edge.
    w, h = g.size
    px = g.load()
    x0, x1 = int(0.03 * w), int(0.97 * w)
    span = (x1 - x0) / 2
    return [sum(1 for x in range(x0, x1, 2) if px[x, y] < thr) / span for y in range(h)]


def _crop_lines(rows, min_cover):
    lines = []
    for y, r in enumerate(rows):
        if r > min_cover:
            if lines and y - lines[-1][1] <= 2:
                lines[-1][1] = y
            else:
                lines.append([y, y])
    return lines


def drawing_only(im: Image.Image) -> Image.Image | None:
    """Cut a card scan down to the table drawings: drop the header (number, title),
    the 'Variaties' table and the legend at the bottom. None if the layout is not recognised."""
    g = im.convert("L")
    w, h = g.size
    ink = _crop_rows(g, 200)
    lines = _crop_lines(ink, 0.9)
    if not lines or lines[0][1] > 0.3 * h:
        return None
    top = lines[0][1] + 3
    below = [l for l in lines[1:] if l[0] > top + 0.15 * h]
    if below:
        # Above the first table line sits the heading 'Variaties': skip the gap, the heading, the gap.
        y = below[0][0] - 2
        while y > top and ink[y] <= CROP_INK:
            y -= 1
        while y > top and ink[y] > CROP_INK:
            y -= 1
        bottom = y
    else:
        # No variations table: stop above the legend, the last block of ink on the card.
        y = h - 1 - int(0.02 * h)  # above the dotted frame
        while y > top and ink[y] <= CROP_INK:
            y -= 1
        while y > top and ink[y] > CROP_INK:
            y -= 1
        bottom = y
    if bottom - top < 0.15 * h:
        return None
    box = g.crop((int(0.03 * w), top, int(0.97 * w), bottom)).point(lambda v: 255 if v < 160 else 0).getbbox()
    if not box:
        return None
    pad = int(0.02 * w)
    l, t, r, b = box
    l, r = l + int(0.03 * w), r + int(0.03 * w)
    return im.crop((max(0, l - pad), top + max(0, t - pad), min(w, r + pad), top + min(bottom - top, b + pad)))


def save_crop(img: Image.Image, out_dir: Path, name: str) -> None:
    """Write crop/<name>: the table drawings without number and variations (whole card if the layout is unknown)."""
    crop_dir = out_dir / "crop"
    crop_dir.mkdir(parents=True, exist_ok=True)
    part = drawing_only(img.convert("RGB")) or img.convert("RGB")
    part.save(crop_dir / name, "WEBP", quality=80, method=6)


def extract_drawings(wb, out_dir: Path, report: list[str]) -> dict[int | str, str]:
    """Map card number (or "AP n") -> WebP file name, using the anchor row of each image."""
    ws = wb[SHEET_DRAWINGS]
    numbers_by_row: dict[int, int | str] = {}
    for row in range(1, ws.max_row + 1):
        key = card_key(ws.cell(row, 1).value)
        if key is not None:
            numbers_by_row[row] = key
    sorted_rows = sorted(numbers_by_row)

    out_dir.mkdir(parents=True, exist_ok=True)
    drawings: dict[int | str, str] = {}
    pages: dict[str, list] = {}  # warm-up programs: every sheet, stacked below each other
    for image in ws._images:
        anchor_row = image.anchor._from.row + 1  # 0-based in the drawing XML
        candidates = [r for r in sorted_rows if r <= anchor_row]
        if not candidates:
            report.append(f"tekening op rij {anchor_row}: geen kaartnummer gevonden")
            continue
        number = numbers_by_row[candidates[-1]]
        if isinstance(number, str):
            with Image.open(io.BytesIO(image._data())) as img:
                pages.setdefault(number, []).append(img.convert("RGB"))
            continue
        if number in drawings:
            report.append(f"kaart {number}: meer dan één tekening, de eerste wordt gebruikt")
            continue
        data = image._data()
        with Image.open(io.BytesIO(data)) as img:
            img = img.convert("RGBA") if img.mode in ("P", "LA", "RGBA") else img.convert("RGB")
            name = f"{number}.webp"
            img.save(out_dir / name, "WEBP", quality=82, method=6)
            save_crop(img, out_dir, name)
        drawings[number] = name
    for label, imgs in pages.items():
        width = max(i.width for i in imgs)
        sheet = Image.new("RGB", (width, sum(i.height for i in imgs)), "white")
        y = 0
        for i in imgs:
            sheet.paste(i, (0, y))
            y += i.height
        name = f"{label.replace(' ', '')}.webp"
        sheet.save(out_dir / name, "WEBP", quality=82, method=6)
        drawings[label] = name
    return drawings


def read_cards(path: Path, drawings_dir: Path) -> tuple[list[Exercise], list[str], dict]:
    report: list[str] = []
    wb = openpyxl.load_workbook(path)
    ws = wb[SHEET_CARDS]
    header = [clean(c.value) for c in ws[1]]
    col = {name: idx for idx, name in enumerate(header) if name}

    def get(row, name):
        return clean(row[col[name]]) if name in col else None

    drawings = extract_drawings(wb, drawings_dir, report)

    exercises: list[Exercise] = []
    stats = {"base": 0, "variants": 0, "warmup": 0, "unparsed_lines": 0, "unapplied_variation_parts": 0,
             "with_remarks": 0, "without_drawing": []}

    for row in ws.iter_rows(min_row=2, values_only=True):
        number = card_key(row[col["Nr"]])
        if number is None:
            if row[col["Nr"]] is not None:
                report.append(f"rij met Nr '{row[col['Nr']]}': onbekend nummer, overgeslagen")
            continue
        card_type_raw = get(row, "Kaartsoort")
        if isinstance(number, str):
            # Warm-up program: the text is a program, not ball paths.
            exercises.append(Exercise(
                number=None, variant=None, card_type="warmup", attack_defense=None, form=None,
                regularity=None, serves=[], ball_paths_text=get(row, "Verloop balwegen"),
                repeat_from=None, repeat_from_step=None, instruction=get(row, "Instructie"),
                variation_text=None, remarks=get(row, "Opmerkingen"), level=None, duration_min=None,
                theme_text=get(row, "Thema / doel"), drawing_path=drawings.get(number), title=number,
            ))
            stats["warmup"] += 1
            if not drawings.get(number):
                stats["without_drawing"].append(number)
            continue
        if card_type_raw not in CARD_TYPES:
            report.append(f"kaart {number}: onbekende kaartsoort '{card_type_raw}', overgeslagen")
            continue
        ball_text = get(row, "Verloop balwegen")
        repeat_from = get(row, "Herhalen vanaf")
        m = REPEAT_STEP_RE.search(repeat_from or "")
        level = get(row, "Niveau")
        duration = get(row, "Duur (min)")
        remarks = get(row, "Opmerkingen")
        base = Exercise(
            number=number,
            variant=None,
            card_type=CARD_TYPES[card_type_raw],
            attack_defense=ATTACK_DEFENSE.get(get(row, "Aanval / Verdediging") or ""),
            form=FORMS.get(get(row, "Vorm") or ""),
            regularity=REGULARITY.get(get(row, "Regelmaat") or ""),
            serves=parse_serves(get(row, "Opslag"), report, number),
            ball_paths_text=ball_text,
            repeat_from=repeat_from,
            repeat_from_step=int(m.group(1)) if m else None,
            instruction=get(row, "Instructie"),
            variation_text=None,
            remarks=remarks,
            level=int(float(level)) if level and level.replace(".", "").isdigit() else None,
            duration_min=int(float(duration)) if duration and duration.replace(".", "").isdigit() else None,
            theme_text=get(row, "Thema / doel"),
            drawing_path=drawings.get(number),
            ball_paths=parse_ball_paths(ball_text),
        )
        exercises.append(base)
        stats["base"] += 1
        stats["unparsed_lines"] += sum(1 for p in base.ball_paths if not p.parsed)
        if remarks:
            stats["with_remarks"] += 1
            report.append(f"kaart {number}: opmerking: {remarks}")
        if not base.drawing_path:
            stats["without_drawing"].append(number)

        for letter in "abcd":
            variation = get(row, f"Variatie {letter}")
            if not variation:
                continue
            paths, unapplied = apply_variation(base.ball_paths, variation)
            for part in unapplied:
                report.append(f"kaart {number}{letter}: variatie niet toegepast op balwegen: '{part}'")
            stats["unapplied_variation_parts"] += len(unapplied)
            text = "\n".join(p.raw for p in paths) if paths else ball_text
            if any(p.section for p in paths):
                # keep the "Variant I:" headers in the readable text
                lines, current = [], None
                for p in paths:
                    if p.section != current and p.section:
                        lines.append(f"Variant {p.section}:")
                        current = p.section
                    lines.append(("   " if p.section else "") + p.raw)
                text = "\n".join(lines)
            exercises.append(Exercise(
                **{**asdict(base), "ball_paths": paths},
            ))
            variant = exercises[-1]
            variant.variant = letter
            variant.variation_text = variation
            variant.ball_paths_text = text
            variant.remarks = None
            stats["variants"] += 1

    return exercises, report, stats


# ---------------------------------------------------------------------------
# Database
# ---------------------------------------------------------------------------
WARMUP_COLUMNS = ("card_type", "ball_paths_text", "instruction", "remarks", "drawing_path")

UPSERT_SQL = """
insert into public.exercise as e (
  owner_id, number, variant, base_exercise_id, card_type, attack_defense, form, regularity,
  serves, ball_paths_text, repeat_from, repeat_from_step, instruction, variation_text,
  level, duration_min, remarks, drawing_path, source)
values (null, %(number)s, %(variant)s, %(base_id)s, %(card_type)s, %(attack_defense)s, %(form)s,
  %(regularity)s, %(serves)s::public.serve_type[], %(ball_paths_text)s, %(repeat_from)s,
  %(repeat_from_step)s, %(instruction)s, %(variation_text)s, %(level)s, %(duration_min)s,
  %(remarks)s, %(drawing_path)s, 'import')
on conflict (number, coalesce(variant, '')) where owner_id is null do update set
  base_exercise_id = excluded.base_exercise_id,
  card_type = excluded.card_type,
  attack_defense = excluded.attack_defense,
  form = excluded.form,
  regularity = excluded.regularity,
  serves = excluded.serves,
  ball_paths_text = excluded.ball_paths_text,
  repeat_from = excluded.repeat_from,
  repeat_from_step = excluded.repeat_from_step,
  instruction = excluded.instruction,
  variation_text = excluded.variation_text,
  -- level and duration are filled in the app; only overwrite when the Excel has a value
  level = coalesce(excluded.level, e.level),
  duration_min = coalesce(excluded.duration_min, e.duration_min),
  remarks = excluded.remarks,
  drawing_path = excluded.drawing_path
returning id
"""


def write_warmup(cur, ex: Exercise, only_new: bool) -> None:
    """Warm-up programs have no card number: they are kept by their title ("AP 1")."""
    values = {c: getattr(ex, c) for c in WARMUP_COLUMNS}
    cur.execute("select id from public.exercise where owner_id is null and number is null and title = %s",
                (ex.title,))
    found = cur.fetchone()
    if found and not only_new:
        cur.execute(
            "update public.exercise set " + ", ".join(f"{c} = %({c})s" for c in WARMUP_COLUMNS)
            + " where id = %(id)s", {**values, "id": found[0]})
    elif not found:
        cur.execute(
            "insert into public.exercise (owner_id, title, source, " + ", ".join(WARMUP_COLUMNS) + ") "
            "values (null, %(title)s, 'import', " + ", ".join(f"%({c})s" for c in WARMUP_COLUMNS) + ")",
            {**values, "title": ex.title})


def write_database(exercises: list[Exercise], database_url: str, only_new: bool = False) -> None:
    import psycopg  # imported here so parse-only runs need no database driver

    base_ids: dict[int, str] = {}
    with psycopg.connect(database_url) as conn, conn.cursor() as cur:
        existing: set[str] = set()
        if only_new:
            cur.execute("select number::text || coalesce(variant, ''), id from public.exercise "
                        "where owner_id is null and number is not null")
            for key, exercise_id in cur.fetchall():
                existing.add(key)
                if not key[-1].isalpha():
                    base_ids[int(key)] = exercise_id
        for ex in exercises:  # base cards come before their variants
            if ex.number is None:
                write_warmup(cur, ex, only_new)
                continue
            if ex.key in existing:
                continue
            params = {
                "number": ex.number,
                "variant": ex.variant,
                "base_id": base_ids.get(ex.number) if ex.variant else None,
                "card_type": ex.card_type,
                "attack_defense": ex.attack_defense,
                "form": ex.form,
                "regularity": ex.regularity,
                "serves": ex.serves,
                "ball_paths_text": ex.ball_paths_text,
                "repeat_from": ex.repeat_from,
                "repeat_from_step": ex.repeat_from_step,
                "instruction": ex.instruction,
                "variation_text": ex.variation_text,
                "level": ex.level,
                "duration_min": ex.duration_min,
                "remarks": ex.remarks,
                "drawing_path": ex.drawing_path,
            }
            cur.execute(UPSERT_SQL, params)
            exercise_id = cur.fetchone()[0]
            if not ex.variant:
                base_ids[ex.number] = exercise_id
            cur.execute("delete from public.ball_path where exercise_id = %s", (exercise_id,))
            cur.executemany(
                """insert into public.ball_path
                   (exercise_id, position, section, step, player, stroke, direction, raw, parsed)
                   values (%s, %s, %s, %s, %s, %s, %s, %s, %s)""",
                [(exercise_id, p.position, p.section, p.step, p.player, p.stroke, p.direction, p.raw, p.parsed)
                 for p in ex.ball_paths],
            )
        conn.commit()


def supabase_base_url(url: str) -> str:
    """Keep only scheme and host, so a pasted ".../rest/v1/" still works."""
    parts = urllib.parse.urlsplit(url.strip())
    if not parts.scheme or not parts.netloc:
        raise SystemExit(f"SUPABASE_URL lijkt niet geldig (verwacht https://<project>.supabase.co), kreeg: {parts.netloc or '?'}")
    return f"{parts.scheme}://{parts.netloc}"


def storage_request(method: str, url: str, service_key: str, data: bytes | None = None,
                    headers: dict | None = None) -> tuple[int, str]:
    req = urllib.request.Request(url, data=data, method=method, headers={
        "Authorization": f"Bearer {service_key}",
        "apikey": service_key,
        **(headers or {}),
    })
    try:
        with urllib.request.urlopen(req) as resp:
            return resp.status, resp.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as err:
        return err.code, err.read().decode("utf-8", "replace")


def ensure_bucket(base: str, service_key: str) -> None:
    status, body = storage_request("GET", f"{base}/storage/v1/bucket/drawings", service_key)
    if status == 200:
        return
    print(f"Bucket 'drawings' niet gevonden (HTTP {status}: {body[:200]}); wordt aangemaakt.")
    status, body = storage_request(
        "POST", f"{base}/storage/v1/bucket", service_key,
        data=json.dumps({"id": "drawings", "name": "drawings", "public": True}).encode(),
        headers={"Content-Type": "application/json"},
    )
    if status >= 300 and "already exists" not in body.lower():
        raise SystemExit(f"Bucket aanmaken mislukt: HTTP {status}: {body[:300]}")


def upload_drawings(drawings_dir: Path, supabase_url: str, service_key: str) -> int:
    base = supabase_base_url(supabase_url)
    ensure_bucket(base, service_key)
    count = 0
    files = [(f, f.name) for f in sorted(drawings_dir.glob("*.webp"))]
    files += [(f, f"crop/{f.name}") for f in sorted((drawings_dir / "crop").glob("*.webp"))]
    for file, key in files:
        status, body = storage_request(
            "POST", f"{base}/storage/v1/object/drawings/{key}", service_key,
            data=file.read_bytes(),
            headers={"Content-Type": "image/webp", "x-upsert": "true", "Cache-Control": "max-age=31536000"},
        )
        if status >= 300:
            raise SystemExit(f"Opladen van {key} mislukt: HTTP {status}: {body[:300]}")
        count += 1
    return count


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("xlsx", type=Path)
    parser.add_argument("--out", type=Path, default=Path("build/import"))
    parser.add_argument("--database-url", default=os.environ.get("SUPABASE_DB_URL"))
    parser.add_argument("--supabase-url", default=os.environ.get("SUPABASE_URL"))
    parser.add_argument("--service-role-key", default=os.environ.get("SUPABASE_SERVICE_ROLE_KEY"))
    parser.add_argument("--parse-only", action="store_true", help="ignore database and storage settings")
    parser.add_argument("--skip-database", action="store_true", help="only upload the drawings")
    parser.add_argument("--only-new", action="store_true", help="only add cards that are not in the database yet")
    args = parser.parse_args()

    drawings_dir = args.out / "drawings"
    exercises, report, stats = read_cards(args.xlsx, drawings_dir)

    args.out.mkdir(parents=True, exist_ok=True)
    (args.out / "exercises.json").write_text(
        json.dumps([asdict(e) for e in exercises], ensure_ascii=False, indent=1), encoding="utf-8")

    summary = [
        f"Basisoefeningen: {stats['base']} (verwacht 608)",
        f"Varianten: {stats['variants']} (verwacht 940)",
        f"Opwarmingsprogramma's: {stats['warmup']}",
        f"Totaal: {stats['base'] + stats['variants']}",
        f"Tekeningen: {len(list(drawings_dir.glob('*.webp')))}",
        f"Kaarten zonder tekening: {stats['without_drawing'] or 'geen'}",
        f"Balweg-regels als vrije tekst: {stats['unparsed_lines']}",
        f"Variatie-delen niet toegepast op balwegen: {stats['unapplied_variation_parts']}",
        f"Kaarten met opmerkingen: {stats['with_remarks']}",
    ]
    (args.out / "report.txt").write_text("\n".join(summary + ["", *report]) + "\n", encoding="utf-8")
    print("\n".join(summary))
    print(f"Rapport: {args.out / 'report.txt'}")

    if args.parse_only:
        return 0
    if args.database_url and not args.skip_database:
        write_database(exercises, args.database_url, args.only_new)
        print("Database bijgewerkt.")
    if args.supabase_url and args.service_role_key:
        n = upload_drawings(drawings_dir, args.supabase_url, args.service_role_key)
        print(f"{n} tekeningen opgeladen.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
