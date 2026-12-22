// Stroke technique in calm still pictures: per stroke the four moments (ready, backswing, contact,
// follow-through) of a right-handed player, seen from the side. Pure data and geometry, no React.
//
// Units are centimetres, the floor is y = 0, the player looks to the right (+x), the table edge is at x = 62.
// The playing arm is on the side of the viewer.

export const STROKES = [
  "fhCounter", "bhCounter", "fhTopspin", "bhTopspin", "fhPush", "bhPush", "fhBlock", "bhBlock",
  "fhFlick", "bhFlick", "smash", "serve", "fhChop", "bhChop", "drop",
] as const;
export type Stroke = (typeof STROKES)[number];
export const isStroke = (v: string): v is Stroke => (STROKES as readonly string[]).includes(v);

export type Pt = [number, number];
export const PHASES = ["ready", "back", "contact", "follow"] as const;
export type Phase = (typeof PHASES)[number];

type Pose = {
  hip: Pt;
  lean: number; // degrees forward from upright
  near: Pt; // right foot (viewer's side)
  far: Pt;
  hand: Pt; // playing hand
  bat: number; // direction of the blade seen from the hand, degrees (0 = towards the table, 90 = up)
  left: Pt; // other hand
  turn?: number; // 0 = shoulders face the table, 1 = turned sideways
};
export type Figure = {
  hip: Pt; shoulder: Pt; farShoulder: Pt; head: Pt; knee: Pt; farKnee: Pt; near: Pt; far: Pt;
  elbow: Pt; hand: Pt; bat: number; blade: Pt; leftElbow: Pt; left: Pt; lean: number;
};
export type Drawing = { figures: Record<Phase, Figure>; ball: Pt; path: Pt[]; incoming: Pt; outgoing: Pt; backhand: boolean; away: number; held?: Partial<Record<Phase, Pt>> };

const TRUNK = 50, NECK = 21, THIGH = 45, SHIN = 43, UPPER = 29, FORE = 27, BLADE = 15;
const rad = (d: number) => (d * Math.PI) / 180;

// Two bones of fixed length between two points: where is the joint in between? side = +1 bends to the right.
export function joint(a: Pt, b: Pt, l1: number, l2: number, side: number): { mid: Pt; end: Pt } {
  let dx = b[0] - a[0], dy = b[1] - a[1];
  let d = Math.hypot(dx, dy) || 0.01;
  const max = l1 + l2 - 0.5, min = Math.abs(l1 - l2) + 0.5;
  const k = Math.min(max, Math.max(min, d)) / d;
  dx *= k; dy *= k; d *= k;
  const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  const ux = dx / d, uy = dy / d;
  return { mid: [a[0] + ux * along + uy * h * side, a[1] + uy * along - ux * h * side], end: [a[0] + dx, a[1] + dy] };
}

function figure(p: Pose): Figure {
  const s = Math.sin(rad(p.lean)), c = Math.cos(rad(p.lean));
  const top: Pt = [p.hip[0] + s * TRUNK, p.hip[1] + c * TRUNK];
  const turn = p.turn ?? 0;
  const shoulder: Pt = [top[0] - 1 - turn * 9, top[1] - 3];
  const farShoulder: Pt = [top[0] + 2 + turn * 9, top[1] - 2];
  const head: Pt = [top[0] + s * NECK + 3, top[1] + c * NECK];
  const leg = joint(p.hip, [p.near[0], p.near[1] + 7], THIGH, SHIN, -1);
  const farLeg = joint([p.hip[0] + 3, p.hip[1]], [p.far[0], p.far[1] + 7], THIGH, SHIN, -1);
  const arm = joint(shoulder, p.hand, UPPER, FORE, 1);
  const leftArm = joint(farShoulder, p.left, UPPER, FORE, 1);
  const b = rad(p.bat);
  return {
    hip: p.hip, shoulder, farShoulder, head, knee: leg.mid, farKnee: farLeg.mid, near: p.near, far: p.far,
    elbow: arm.mid, hand: arm.end, bat: p.bat, blade: [arm.end[0] + Math.cos(b) * BLADE, arm.end[1] + Math.sin(b) * BLADE],
    leftElbow: leftArm.mid, left: leftArm.end, lean: p.lean,
  };
}

// The stance everything starts from: knees bent, weight on the front of the feet, bat above the table.
const READY: Pose = { hip: [-8, 78], lean: 32, near: [-16, 0], far: [6, 0], hand: [40, 96], bat: 25, left: [44, 100] };
// Forehand stance: right foot back.
const FH: Partial<Pose> = { near: [-26, 0], far: [14, 0] };
// One step in, right foot under the table, for short balls.
const IN: Partial<Pose> = { near: [44, 0], far: [-8, 0], hip: [16, 78], lean: 38 };

type Spec = { back: Partial<Pose>; contact: Partial<Pose>; follow: Partial<Pose>; from: Pt; to: Pt; backhand?: boolean; away?: number; ready?: Partial<Pose> };
const SPECS: Record<Stroke, Spec> = {
  fhCounter: {
    back: { ...FH, hip: [-14, 79], lean: 22, turn: 1, hand: [-36, 92], bat: 190, left: [34, 104] },
    contact: { ...FH, hip: [-5, 80], lean: 26, turn: 0.3, hand: [34, 100], bat: 62, left: [22, 104] },
    follow: { ...FH, hip: [2, 82], lean: 24, hand: [57, 124], bat: 72, left: [6, 100] },
    from: [104, 110], to: [104, 104],
  },
  bhCounter: {
    back: { hip: [-9, 78], lean: 32, hand: [27, 92], bat: 25, left: [36, 98] },
    contact: { hip: [-8, 79], lean: 30, hand: [42, 101], bat: 62, left: [28, 94] },
    follow: { hip: [-7, 80], lean: 28, hand: [52, 112], bat: 38, left: [24, 92] },
    from: [104, 110], to: [104, 105], backhand: true,
  },
  fhTopspin: {
    back: { ...FH, near: [-32, 0], hip: [-20, 70], lean: 26, turn: 1, hand: [-34, 58], bat: -35, left: [26, 92] },
    contact: { ...FH, near: [-32, 0], hip: [-6, 78], lean: 24, turn: 0.3, hand: [28, 100], bat: 42, left: [14, 104] },
    follow: { ...FH, near: [-30, 0], hip: [4, 83], lean: 20, hand: [52, 145], bat: 78, left: [-6, 104] },
    from: [104, 100], to: [102, 122],
  },
  bhTopspin: {
    back: { hip: [-10, 72], lean: 38, hand: [18, 70], bat: -20, left: [34, 96] },
    contact: { hip: [-8, 77], lean: 30, hand: [40, 98], bat: 48, left: [24, 92] },
    follow: { hip: [-6, 81], lean: 24, hand: [56, 130], bat: 40, left: [18, 88] },
    from: [104, 100], to: [102, 122], backhand: true,
  },
  fhPush: {
    back: { ...IN, turn: 0.5, hand: [62, 106], bat: 52, left: [60, 96] },
    contact: { ...IN, turn: 0.2, hand: [80, 90], bat: 14, left: [56, 96] },
    follow: { ...IN, hand: [90, 86], bat: 6, left: [52, 96] },
    from: [132, 104], to: [136, 100],
  },
  bhPush: {
    back: { hip: [-4, 77], lean: 36, hand: [44, 108], bat: 56, left: [42, 98] },
    contact: { hip: [0, 77], lean: 38, hand: [58, 91], bat: 14, left: [40, 96] },
    follow: { hip: [2, 77], lean: 38, hand: [70, 87], bat: 6, left: [38, 95] },
    from: [112, 104], to: [120, 100], backhand: true,
  },
  fhBlock: {
    back: { ...FH, hip: [-9, 79], lean: 28, turn: 0.5, hand: [28, 100], bat: 64, left: [30, 102] },
    contact: { ...FH, hip: [-6, 79], lean: 28, turn: 0.3, hand: [40, 100], bat: 58, left: [26, 102] },
    follow: { ...FH, hip: [-5, 79], lean: 28, hand: [48, 102], bat: 54, left: [24, 101] },
    from: [104, 116], to: [106, 104],
  },
  bhBlock: {
    back: { hip: [-8, 78], lean: 32, hand: [36, 98], bat: 62, left: [36, 98] },
    contact: { hip: [-7, 78], lean: 32, hand: [44, 99], bat: 56, left: [32, 96] },
    follow: { hip: [-7, 78], lean: 31, hand: [51, 101], bat: 52, left: [30, 95] },
    from: [104, 116], to: [106, 104], backhand: true,
  },
  fhFlick: {
    back: { ...IN, turn: 0.4, hand: [54, 92], bat: -4, left: [52, 100] },
    contact: { ...IN, turn: 0.2, hand: [70, 96], bat: 38, left: [46, 100] },
    follow: { ...IN, hand: [84, 112], bat: 72, left: [42, 100] },
    from: [116, 104], to: [122, 110],
  },
  bhFlick: {
    back: { ...IN, hand: [66, 96], bat: 230, left: [36, 98] },
    contact: { ...IN, hand: [70, 101], bat: 58, left: [42, 98] },
    follow: { ...IN, hand: [82, 112], bat: 18, left: [38, 96] },
    from: [118, 104], to: [124, 112], backhand: true,
  },
  smash: {
    back: { ...FH, near: [-32, 0], hip: [-18, 83], lean: 12, turn: 1, hand: [-46, 122], bat: 120, left: [30, 128] },
    contact: { ...FH, near: [-28, 0], hip: [0, 86], lean: 18, turn: 0.2, hand: [36, 134], bat: 66, left: [16, 112] },
    follow: { ...FH, near: [-4, 0], hip: [8, 80], lean: 34, hand: [50, 96], bat: -10, left: [4, 100] },
    from: [104, 146], to: [106, 104],
  },
  serve: {
    ready: { ...FH, near: [-30, 0], hip: [-10, 80], lean: 30, turn: 0.6, hand: [22, 102], bat: 40, left: [38, 98] },
    back: { ...FH, near: [-30, 0], hip: [-14, 82], lean: 22, turn: 1, hand: [-44, 112], bat: 125, left: [40, 124] },
    contact: { ...FH, near: [-30, 0], hip: [-7, 78], lean: 32, turn: 0.4, hand: [30, 92], bat: -6, left: [20, 106] },
    follow: { ...FH, near: [-24, 0], hip: [-2, 78], lean: 32, hand: [44, 86], bat: -20, left: [16, 104] },
    from: [50, 132], to: [98, 82],
  },
  fhChop: {
    away: 45,
    back: { ...FH, near: [-32, 0], hip: [-16, 80], lean: 16, turn: 1, hand: [-36, 130], bat: 100, left: [28, 108] },
    contact: { ...FH, near: [-32, 0], hip: [-10, 72], lean: 26, turn: 0.6, hand: [16, 78], bat: 8, left: [24, 100] },
    follow: { ...FH, near: [-30, 0], hip: [-4, 70], lean: 32, turn: 0.2, hand: [38, 64], bat: 2, left: [14, 98] },
    from: [96, 96], to: [104, 92],
  },
  bhChop: {
    away: 45,
    back: { hip: [-10, 80], lean: 18, hand: [27, 130], bat: 82, left: [34, 116] },
    contact: { hip: [-7, 73], lean: 28, hand: [32, 80], bat: 4, left: [10, 98] },
    follow: { hip: [-4, 71], lean: 32, hand: [46, 66], bat: 0, left: [2, 96] },
    from: [98, 98], to: [106, 94], backhand: true,
  },
  drop: {
    back: { ...IN, turn: 0.3, hand: [50, 98], bat: 44, left: [52, 100] },
    contact: { ...IN, turn: 0.1, hand: [70, 93], bat: 40, left: [48, 98] },
    follow: { ...IN, hand: [68, 92], bat: 38, left: [46, 98] },
    from: [116, 112], to: [112, 92],
  },
};

const cache = new Map<Stroke, Drawing>();
export function drawing(stroke: Stroke): Drawing {
  const known = cache.get(stroke);
  if (known) return known;
  const s = SPECS[stroke];
  const figures = {
    ready: figure({ ...READY, ...s.ready }),
    back: figure({ ...READY, ...s.back }),
    contact: figure({ ...READY, ...s.contact }),
    follow: figure({ ...READY, ...s.follow }),
  };
  const c = figures.contact;
  const n = rad(c.bat - 90);
  const ball: Pt = [c.blade[0] + Math.cos(n) * 3.4, c.blade[1] + Math.sin(n) * 3.4];
  const result: Drawing = {
    figures, ball, path: [figures.back.blade, c.blade, figures.follow.blade],
    incoming: s.from, outgoing: s.to, backhand: !!s.backhand, away: s.away ?? 0,
  };
  // The ball of a serve: on the flat hand first, then thrown up.
  if (stroke === "serve") result.held = { ready: [figures.ready.left[0] + 4, figures.ready.left[1] + 7], back: [figures.back.left[0] + 4, figures.back.left[1] + 26] };
  cache.set(stroke, result);
  return result;
}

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
