// The strokes that are explained under "Slagtechniek": which 3D stroke belongs to which page.
import type { Kind } from "./exercise-3d/strokes";

export const STROKES = [
  "fhCounter", "bhCounter", "fhTopspin", "bhTopspin", "fhPush", "bhPush", "fhBlock", "bhBlock",
  "fhFlick", "bhFlick", "smash", "serve", "fhChop", "bhChop", "drop",
] as const;
export type Stroke = (typeof STROKES)[number];
export const isStroke = (v: string): v is Stroke => (STROKES as readonly string[]).includes(v);

export const PHASES = ["ready", "back", "contact", "follow"] as const;
export type Phase = (typeof PHASES)[number];

type Shown = { kind: Kind; stepIn?: boolean; name?: "serveLong" | "serveShort" | "forehand" | "backhand" };
const TWO: Partial<Record<Stroke, Shown[]>> = {
  serve: [{ kind: "serveLong", name: "serveLong" }, { kind: "serveShort", name: "serveShort" }],
  smash: [{ kind: "fhSmash", name: "forehand" }, { kind: "bhSmash", name: "backhand" }],
  drop: [{ kind: "fhDrop", stepIn: true, name: "forehand" }, { kind: "bhDrop", stepIn: true, name: "backhand" }],
};
const STEP_IN: Stroke[] = ["fhPush", "fhFlick", "bhFlick"]; // short balls: right foot under the table
/** The 3D strokes of a page; the first one is shown first. */
export const shownOf = (s: Stroke): Shown[] => TWO[s] ?? [{ kind: s as Kind, stepIn: STEP_IN.includes(s) }];

/** Still picture of a moment, made by scripts/technique-pictures.mjs. Phones keep files under /3d: new pictures get a new folder name. */
export const pictureOf = (kind: Kind, phase: Phase) => `/3d/strokes-1/${kind}-${phase}.webp`;

/** Strokes named on an exercise card ("rughand of voorhand topspin") → the pages that explain them. */
export function strokesOf(texts: (string | null | undefined)[]): Stroke[] {
  const found = new Set<Stroke>();
  for (const text of texts) {
    const s = (text ?? "").toLowerCase();
    if (!s) continue;
    if (s.includes("opslag")) found.add("serve");
    let hands: ("fh" | "bh")[] = [];
    // The hand counts for the strokes after it: "voorhand block of voorhand contra", "rughand of voorhand topspin".
    let open = false;
    for (const w of s.match(/voorhand|rughand|topspin|contra|snijden|terugleggen|block|flip|smash|verdediging|stopbal/g) ?? []) {
      if (w === "voorhand" || w === "rughand") {
        if (!open) hands = [];
        hands.push(w === "voorhand" ? "fh" : "bh");
        open = true;
        continue;
      }
      open = false;
      if (w === "smash") found.add("smash");
      else if (w === "stopbal") found.add("drop");
      else {
        const kind = { topspin: "Topspin", contra: "Counter", snijden: "Push", terugleggen: "Push", block: "Block", flip: "Flick", verdediging: "Chop" }[w]!;
        for (const h of hands.length ? hands : (["fh", "bh"] as const)) found.add(`${h}${kind}` as Stroke);
      }
    }
  }
  return STROKES.filter((x) => found.has(x));
}
