// Animation of an exercise card seen from above: the ball follows the parsed ball paths,
// the players step aside to take each ball with forehand or backhand.
// Pure functions (no React, no DOM) so the timeline can be built on the server or tested.
//
// Coordinates match the drawings (src/lib/board.ts): one table panel 200 x 300,
// A below the net facing up (A's right = screen right), B above facing down (B's right = screen left).
// Both players are right-handed, like on the cards.

export type AnimPath = { section: string | null; step: number | null; player: string | null; stroke: string | null; direction: string | null; parsed: boolean };
export type Player = "A" | "B";
export type StrokeKind = "FH" | "BH" | "serve";
type Zone = "VH" | "RH" | "midden";
export type Pt = [number, number];

export const TABLE = { x: 45, y: 62, w: 110, h: 176 };
export const NET_Y = TABLE.y + TABLE.h / 2;
const ZONE_X: Record<Player, Record<Zone, number>> = { A: { VH: 128, midden: 100, RH: 72 }, B: { VH: 72, midden: 100, RH: 128 } };
const DEPTH: Record<Player, { long: number; short: number }> = { A: { long: 212, short: 178 }, B: { long: 88, short: 122 } };
const CONTACT_Y: Record<Player, number> = { A: 250, B: 50 };
export const T = 1.35; // seconds per ball at normal speed

/** What is done with the ball, for the 3D players. */
export type Move = "serve" | "counter" | "topspin" | "push" | "short" | "block" | "flick" | "smash" | "chop" | "drop";
export type Shot = { n: number; player: Player; kind: StrokeKind; move: Move; anyHand: boolean; t: number; contact: Pt; land: Pt; next: Pt; short: boolean };
export type Animation = { shots: Shot[]; loop: number; steps: number[]; arrows: { n: number; from: Pt; to: Pt }[] };

const other = (p: Player): Player => (p === "A" ? "B" : "A");

// "VH van B of midden B (kort)" -> options [{zone VH, short false}, {zone midden, short true}]
function directions(text: string): { zone: Zone; short: boolean }[] | null {
  const out: { zone: Zone; short: boolean }[] = [];
  for (const part of text.split(/\s+of\s+/)) {
    const m = part.match(/^(VH|RH|midden)\b/);
    if (!m) return null;
    out.push({ zone: m[1] as Zone, short: /\(kort\)/.test(part) });
  }
  return out.length ? out : null;
}

// "rughand of voorhand topspin" -> ["BH", "FH"]; serves are played with the forehand.
function kinds(stroke: string): StrokeKind[] {
  const s = stroke.toLowerCase();
  if (s.includes("opslag")) return ["serve"];
  const words = s.match(/voorhand|rughand/g);
  if (!words) return ["FH"];
  return words.map((w) => (w === "rughand" ? "BH" : "FH"));
}

const MOVES: Record<string, Move> = {
  opslag: "serve", contra: "counter", topspin: "topspin", snijden: "push", terugleggen: "short", block: "block", blok: "block",
  flip: "flick", smash: "smash", verdediging: "chop", stopbal: "drop",
};
/** The stroke for each hand named, in the order of kinds(): "rughand of voorhand topspin" -> topspin, topspin. */
export function moves(stroke: string): Move[] {
  const s = stroke.toLowerCase();
  if (s.includes("opslag")) return ["serve"];
  const out: (Move | null)[] = [];
  let last: Move | null = null;
  for (const w of s.match(/voorhand|rughand|contra|topspin|snijden|terugleggen|block|blok|flip|smash|verdediging|stopbal/g) ?? []) {
    if (w === "voorhand" || w === "rughand") { out.push(null); continue; }
    last = MOVES[w];
    for (let i = out.length - 1; i >= 0 && !out[i]; i--) out[i] = last;
  }
  if (!out.length) return [last ?? "counter"];
  return out.map((m) => m ?? last ?? "counter");
}

type Step = { n: number; player: Player; kinds: StrokeKind[]; moves: Move[]; anyHand: boolean; dirs: { zone: Zone; short: boolean }[]; shortStroke: boolean };

/**
 * Builds the animation for one section of a card, or null when the ball paths cannot be animated
 * (unparsed lines, players who do not alternate, a direction we cannot place).
 * The rally stops before "vrij spel" (no direction): from there the point is played out freely.
 */
export function buildAnimation(paths: AnimPath[], repeatFromStep: number | null, section: string | null = null): Animation | null {
  const rows = paths.filter((p) => (p.section ?? null) === section);
  if (!rows.length || rows.some((p) => !p.parsed)) return null;
  const steps: Step[] = [];
  for (const p of rows) {
    if (!p.direction) break; // free play: the drill ends here
    if ((p.player !== "A" && p.player !== "B") || !p.step || !p.stroke) return null;
    const dirs = directions(p.direction);
    if (!dirs) return null;
    if (steps.length && steps[steps.length - 1].player === p.player) return null;
    steps.push({ n: p.step, player: p.player, kinds: kinds(p.stroke), moves: moves(p.stroke), anyHand: !/voorhand|rughand|opslag/i.test(p.stroke), dirs, shortStroke: /kort|stopbal/i.test(p.stroke) });
  }
  if (steps.length < 2) return null;

  // Play the card once, then repeat from the given step (twice), like the trainer explains it.
  const order = steps.map((_, i) => i);
  const from = repeatFromStep ? steps.findIndex((s) => s.n === repeatFromStep) : -1;
  if (from >= 0) {
    const tail = order.slice(from);
    // the repeat must hand the ball back to the right player
    if (steps[from].player === other(steps[steps.length - 1].player)) order.push(...tail, ...tail);
  }

  const shots: Shot[] = [];
  const seen = new Map<number, number>(); // how often a step was played: alternatives ("of") take turns
  order.forEach((si, i) => {
    const st = steps[si];
    const round = seen.get(si) ?? 0;
    seen.set(si, round + 1);
    const kind = st.kinds[round % st.kinds.length];
    const dir = st.dirs[round % st.dirs.length];
    const to = other(st.player);
    const short = dir.short || st.shortStroke;
    const land: Pt = [ZONE_X[to][dir.zone], short ? DEPTH[to].short : DEPTH[to].long];
    // a serve starts from the server's backhand corner (forehand serve), a rally ball where it was met
    const contact: Pt = i === 0 ? [st.player === "A" ? 62 : 138, CONTACT_Y[st.player]] : shots[i - 1].next;
    // the ball keeps its direction past the bounce to where the receiver meets it
    const dx = land[0] - contact[0];
    const nextY = short ? (to === "A" ? 236 : 64) : CONTACT_Y[to];
    const next: Pt = [Math.max(40, Math.min(160, land[0] + dx * 0.18)), nextY];
    shots.push({ n: st.n, player: st.player, kind, move: st.moves[round % st.kinds.length] ?? "counter", anyHand: st.anyHand, t: i * T, contact, land, next, short });
  });
  // Arrows as on the card: the first time through each step
  const arrows = shots.slice(0, steps.length).map((s) => ({ n: s.n, from: [s.contact[0], s.contact[1] + (s.player === "A" ? -14 : 14)] as Pt, to: s.land }));
  return { shots, loop: shots.length * T + 0.8, steps: steps.map((s) => s.n), arrows };
}

/** The sections ("I", "II", ...) of a card that can be animated; [null] for a card without sections. */
export function animatableSections(paths: AnimPath[], repeatFromStep: number | null): (string | null)[] {
  const sections = [...new Set(paths.map((p) => p.section ?? null))];
  return sections.filter((s) => buildAnimation(paths, repeatFromStep, s));
}

// ---------------------------------------------------------------------------
// Ball
// ---------------------------------------------------------------------------

/** Ball position over one shot (u 0..1): x, y on the table and height (0 = touching the table). */
export function ballAt(shot: Shot, u: number): [number, number, number] {
  const { contact: c, land: l, next: n } = shot;
  const pts: [Pt, number][] =
    shot.kind === "serve"
      ? [[c, 0.35], [[c[0] + (l[0] - c[0]) * 0.22, shot.player === "A" ? (shot.short ? 205 : 222) : (shot.short ? 95 : 78)], 0], [l, 0], [n, shot.short ? 0.25 : 0.45]]
      : [[c, 0.5], [l, 0], [n, shot.short ? 0.25 : 0.45]];
  const seg = pts.slice(1).map(([b], k) => Math.hypot(b[0] - pts[k][0][0], b[1] - pts[k][0][1]));
  const total = seg.reduce((a, b) => a + b, 0);
  let d = u * total;
  for (let k = 0; k < seg.length; k++) {
    if (d <= seg[k] || k === seg.length - 1) {
      const f = Math.min(1, d / (seg[k] || 1));
      const [a, ha] = pts[k];
      const [b, hb] = pts[k + 1];
      return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, ha + (hb - ha) * f + Math.sin(Math.PI * f) * 0.55];
    }
    d -= seg[k];
  }
  return [n[0], n[1], 0];
}

// ---------------------------------------------------------------------------
// Players
// ---------------------------------------------------------------------------

// Where the bat meets the ball, relative to the player (A's frame: facing -y, right = +x).
const LOCAL_CONTACT: Record<StrokeKind, Pt> = { FH: [18, -9], BH: [-1, -14], serve: [15, -7] };
// Bat over the stroke (phase -0.6 .. 0.6, 0 = contact): short backswing, fast swing, relaxed recovery.
const BAT_KEYS: Record<StrokeKind, number[][]> = {
  FH: [[-0.6, 12, -7], [-0.3, 21, 6], [0, 18, -9], [0.17, 6, -18], [0.6, 10, -9]],
  BH: [[-0.6, 6, -11], [-0.3, -6, -6], [0, -1, -14], [0.17, 9, -19], [0.6, 6, -11]],
  serve: [[-0.6, 12, 0], [-0.3, 22, 10], [0, 15, -7], [0.17, 4, -15], [0.6, 10, -9]],
};
// Upper-body turn in degrees (+ = right shoulder back).
const TURN_KEYS: Record<StrokeKind, number[][]> = {
  FH: [[-0.6, 0], [-0.3, 32], [0, 4], [0.17, -26], [0.6, 0]],
  BH: [[-0.6, 0], [-0.3, -14], [0, -2], [0.17, 12], [0.6, 0]],
  serve: [[-0.6, 12], [-0.3, 38], [0, 8], [0.17, -22], [0.6, 0]],
};
export const FEET: Record<"L" | "R", Pt> = { L: [-7, 4], R: [8, 6] }; // right foot a little back

/** Turns a point from A's frame into the player's frame (B faces the other way). */
export const own = (p: Player, [x, y]: Pt): Pt => (p === "A" ? [x, y] : [-x, -y]);
export const turnPt = ([x, y]: Pt, deg: number): Pt => {
  const a = (deg * Math.PI) / 180;
  return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
};

// Smooth curve through key poses (cubic Hermite, Catmull-Rom tangents): no stop at every key.
function curve(keys: number[][], ph: number): number[] {
  ph = Math.max(keys[0][0], Math.min(keys[keys.length - 1][0], ph));
  let k = 0;
  while (k < keys.length - 2 && ph > keys[k + 1][0]) k++;
  const P = (i: number) => keys[Math.max(0, Math.min(keys.length - 1, i))];
  const [p0, p1, p2, p3] = [P(k - 1), P(k), P(k + 1), P(k + 2)];
  const h = p2[0] - p1[0];
  const s = (ph - p1[0]) / h;
  const s2 = s * s, s3 = s2 * s;
  const out: number[] = [];
  for (let j = 1; j < p1.length; j++) {
    const m1 = k === 0 ? 0 : ((p2[j] - p0[j]) / (p2[0] - p0[0])) * h;
    const m2 = k + 1 === keys.length - 1 ? 0 : ((p3[j] - p1[j]) / (p3[0] - p1[0])) * h;
    out.push((2 * s3 - 3 * s2 + 1) * p1[j] + (s3 - 2 * s2 + s) * m1 + (-2 * s3 + 3 * s2) * p2[j] + (s3 - s2) * m2);
  }
  return out;
}
const ease = (f: number) => f * f * (3 - 2 * f);
const clamp01 = (f: number) => Math.max(0, Math.min(1, f));

function standFor(s: Shot): Pt {
  const lc = own(s.player, LOCAL_CONTACT[s.kind]);
  return [s.contact[0] - lc[0], s.contact[1] - lc[1]];
}

// Side steps: the foot on the side you move to goes first, the other follows; the body rides between them.
function sideSteps(p0: Pt, p1: Pt, f: number, p: Player) {
  const n = Math.max(1, Math.round(Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) / 16));
  const lead = (p === "A" ? 1 : -1) * (p1[0] - p0[0]) > 0 ? "R" : "L";
  const frac = { L: 0, R: 0 };
  for (const foot of ["L", "R"] as const) {
    const off = foot === lead ? 0 : 1;
    let done = 0;
    for (let j = 0; j < n; j++) {
      const a = (2 * j + off) / (2 * n), b = (2 * j + off + 1) / (2 * n);
      done += ease(clamp01((f - a) / (b - a)));
    }
    frac[foot] = done / n;
  }
  const at = (g: number): Pt => [p0[0] + (p1[0] - p0[0]) * g, p0[1] + (p1[1] - p0[1]) * g];
  return { L: at(frac.L), R: at(frac.R), body: at((frac.L + frac.R) / 2) };
}

export type PlayerState = { pos: Pt; feet: [Pt, Pt]; turn: number; bat: Pt; kind: StrokeKind; ph: number };

/** Where a player stands and where the bat is at time t (seconds from the serve). */
export function playerState(anim: Animation, p: Player, t: number): PlayerState {
  const mine = anim.shots.filter((s) => s.player === p);
  let prev: Shot | null = null;
  for (const s of mine) if (s.t <= t) prev = s;
  const nextShot = mine.find((s) => s.t > t) ?? null;
  const near = (prev && (!nextShot || t - prev.t < nextShot.t - t) ? prev : nextShot ?? prev)!;
  const ph = (t - near.t) / T;
  let st: { L: Pt; R: Pt; body: Pt };
  if (!prev || !nextShot) {
    const q = standFor((prev ?? nextShot)!);
    st = { L: q, R: q, body: q };
  } else {
    // move after the follow-through, be set before the ball arrives
    const a = prev.t + 0.28 * T, b = nextShot.t - 0.4 * T;
    st = sideSteps(standFor(prev), standFor(nextShot), clamp01((t - a) / (b - a)), p);
  }
  const bat = own(p, curve(BAT_KEYS[near.kind], ph) as Pt);
  return { pos: st.body, feet: [st.L, st.R], turn: curve(TURN_KEYS[near.kind], ph)[0], bat: [st.body[0] + bat[0], st.body[1] + bat[1]], kind: near.kind, ph };
}

/** Two-bone reach (shoulder - elbow - hand) with fixed lengths: the arm bends, it never stretches. */
export function elbow(a: Pt, c: Pt, l1: number, l2: number, body: Pt): [Pt, Pt] {
  const dx = c[0] - a[0], dy = c[1] - a[1];
  const d = Math.hypot(dx, dy) || 0.001;
  const dd = Math.max(Math.abs(l1 - l2) + 0.01, Math.min(l1 + l2 - 0.01, d));
  const ang = Math.atan2(dy, dx);
  const A = Math.acos((l1 * l1 + dd * dd - l2 * l2) / (2 * l1 * dd));
  const e1: Pt = [a[0] + l1 * Math.cos(ang + A), a[1] + l1 * Math.sin(ang + A)];
  const e2: Pt = [a[0] + l1 * Math.cos(ang - A), a[1] + l1 * Math.sin(ang - A)];
  const far = Math.hypot(e1[0] - body[0], e1[1] - body[1]) > Math.hypot(e2[0] - body[0], e2[1] - body[1]) ? e1 : e2;
  return [far, [a[0] + (dx / d) * dd, a[1] + (dy / d) * dd]];
}
