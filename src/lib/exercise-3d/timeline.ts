// From the ball paths of a card (as already worked out for the view from above) to a rally in metres:
// who plays which stroke, where the ball is met, how high and how fast it flies. Pure functions, no three.js.
//
// Axes: x to the right of A, y up, z towards A; the net is at z = 0, the table ends at z = 1.37 and -1.37.
import { NET_Y, type Animation, type Move, type Player, type Shot } from "../exercise-animation.ts";
import type { Kind } from "./strokes.ts";

export type P3 = [number, number, number];
export type Shot3 = {
  n: number; rally: number; p: Player; kind: Kind; stepIn: boolean;
  t: number; d: number; // moment of contact, seconds until the other player hits
  c: P3; land: P3; next: P3; own?: P3; // contact, bounce, next contact, first bounce of a serve
  net: number; up: number; spin: number; // height over the net, arc after the bounce, + = topspin
  feed?: { c: P3; land: P3; d: number; net?: number; up?: number }; // the ball that starts a rally without a serve
};
export type Timeline = {
  shots: Shot3[]; parts: { from: number; to: number }[]; loop: number;
  solo?: { from: number; to: number }; // one stroke of one player, seen from close by; the way of the bat is drawn between these moments
};

export const TOP = 0.76, R = 0.02; // table height, ball radius
export const TOSS = 0.78; // seconds between toss and contact
const X = (x: number) => ((x - 100) / 110) * 1.525, Z = (y: number) => ((y - NET_Y) / 176) * 2.74;

const KIND: Record<Move, [fh: Kind, bh: Kind]> = {
  serve: ["serveLong", "serveLong"], counter: ["fhCounter", "bhCounter"], topspin: ["fhTopspin", "bhTopspin"], push: ["fhPush", "bhPush"],
  short: ["fhShort", "bhPush"], block: ["fhBlock", "bhBlock"], flick: ["fhFlick", "bhFlick"], smash: ["fhSmash", "bhSmash"],
  chop: ["fhChop", "bhChop"], drop: ["fhDrop", "bhDrop"],
};
// seconds to the other player, height over the net, spin
const FLIGHT: Record<Move, [d: number, net: number, spin: number]> = {
  serve: [1.05, 0.05, 1], counter: [1.1, 0.08, 0.6], topspin: [1.1, 0.16, 1.5], push: [1.4, 0.07, -1], short: [1.3, 0.06, -0.7],
  block: [1.15, 0.1, 0], flick: [1.1, 0.07, 0.8], smash: [1.0, 0.04, 0.5], chop: [1.55, 0.14, -1.5], drop: [1.4, 0.07, 0],
};
const REACH_IN: Move[] = ["counter", "push", "short", "block", "flick", "drop"]; // played over the table when the ball is short

/** How far from the net a ball is met. */
function meetAt(move: Move, short: boolean, before: Move | null): number {
  if (move === "chop") return before && ["smash", "topspin", "counter"].includes(before) && !short ? 2.3 : 1.9;
  if (move === "drop") return short ? 0.98 : 1.2;
  if (short) return REACH_IN.includes(move) ? 0.98 : 1.15;
  return move === "smash" ? 1.75 : 1.6;
}

export function buildTimeline(anim: Animation): Timeline {
  const shots: Shot3[] = [];
  const parts: Timeline["parts"] = [];
  let before: Shot | null = null;
  anim.shots.forEach((s, i) => {
    const f = s.player === "A" ? 1 : -1;
    const fresh = i === 0 || s.move === "serve"; // a repeated serve starts a new rally
    const prev = fresh ? null : shots[shots.length - 1];
    const short = !!prev && !!before?.short;
    // "kort terugleggen" names no hand: take the side where the ball comes
    const bh = s.anyHand && prev ? prev.land[0] * f < -0.05 : s.kind === "BH";
    const kind: Kind = s.move === "serve" ? (s.short ? "serveShort" : "serveLong") : KIND[s.move][bh ? 1 : 0];
    const stepIn = s.move === "drop" || (short && REACH_IN.includes(s.move));
    let [d, net, spin] = FLIGHT[s.move];
    if (s.move === "serve" && s.short) [d, net, spin] = [1.3, 0.05, -1];
    if (s.short) d = Math.max(d, 1.3);

    let c: P3, t: number;
    if (prev) {
      const z = meetAt(s.move, short, before!.move) * f, k = (z - prev.c[2]) / (prev.land[2] - prev.c[2]);
      prev.next = c = [Math.max(-0.95, Math.min(0.95, prev.c[0] + (prev.land[0] - prev.c[0]) * k)), 1, z];
      if (s.move === "smash") { prev.net = 0.3; prev.up = 0.5; prev.d = Math.max(prev.d, 1.35); } // a high ball to smash
      if (s.move === "chop") { prev.up = 0.35; prev.d = Math.max(prev.d, 1.15); }
      t = prev.t + prev.d;
    } else {
      if (parts.length) endRally();
      const from = parts.length ? parts[parts.length - 1].to : 0;
      parts.push({ from, to: from });
      const x = s.move === "serve" ? -0.5 : bh ? -0.35 : 0.4;
      c = [x * f, 1, (s.move === "serve" ? 1.5 : meetAt(s.move, false, null)) * f];
      t = from + (s.move === "serve" ? 1.7 : 1.3);
    }
    const land: P3 = [X(s.land[0]), TOP + R, Z(s.land[1])];
    const shot: Shot3 = { n: s.n, rally: parts.length - 1, p: s.player, kind, stepIn, t, d, c, land, next: c, net, up: s.short ? 0.16 : 0.06, spin };
    const along = (z: number): P3 => [c[0] + ((land[0] - c[0]) * (z - c[2])) / (land[2] - c[2]), TOP + R, z];
    shot.next = along(-1.7 * f);
    shot.next[1] = 1;
    if (s.move === "serve") shot.own = along((s.short ? 0.72 : 1.12) * f);
    else if (!prev) shot.feed = { c: [c[0] * 0.4, 1.05, -1.6 * f], land: [c[0] * 0.85, TOP + R, 0.95 * f], d: 1.05 };
    shots.push(shot);
    before = s;
  });
  endRally();
  return { shots, parts, loop: parts[parts.length - 1].to };

  function endRally() {
    parts[parts.length - 1].to = shots[shots.length - 1].t + 1;
  }
}

/** One stroke on its own, over and over, to explain the technique: player A, with a ball that suits the stroke. */
export function buildStroke(kind: Kind, stepIn: boolean, moments: { back: number; follow: number }): Timeline {
  const serve = kind === "serveLong" || kind === "serveShort", bh = kind.startsWith("bh"), short = kind === "serveShort" || kind.endsWith("Drop");
  const move = serve ? "serve" : (Object.keys(KIND) as Move[]).find((m) => KIND[m].includes(kind))!;
  const [d, net, spin] = kind === "serveShort" ? [1.3, 0.05, -1] : FLIGHT[move];
  const t = serve ? 2.5 : 1.4; // a serve starts with a moment of rest
  const c: P3 = [serve ? -0.5 : bh ? -0.35 : 0.4, 1, serve ? 1.5 : meetAt(move, stepIn, "topspin")];
  const land: P3 = [serve ? 0.3 : bh ? 0.35 : -0.4, TOP + R, short ? -0.45 : -1];
  const along = (z: number, y: number): P3 => [c[0] + ((land[0] - c[0]) * (z - c[2])) / (land[2] - c[2]), y, z];
  const shot: Shot3 = { n: 1, rally: 0, p: "A", kind, stepIn, t, d, c, land, next: along(short ? -1 : -1.7, 1), net, up: short ? 0.16 : 0.06, spin };
  if (serve) shot.own = along(short ? 0.72 : 1.12, TOP + R);
  else {
    shot.feed = { c: [-c[0] * 0.6, 1.05, -1.6], land: [c[0] * 0.75, TOP + R, stepIn ? 0.5 : 0.9], d: 1.05 };
    if (move === "smash") Object.assign(shot.feed, { d: 1.35, net: 0.3, up: 0.5 });
    else if (move === "chop") Object.assign(shot.feed, { d: 1.15, up: 0.35 });
    else if (stepIn) Object.assign(shot.feed, { d: 1.3, net: 0.07, up: 0.16 });
  }
  const loop = t + Math.max(1, d);
  return { shots: [shot], parts: [{ from: 0, to: loop }], loop, solo: { from: t + moments.back, to: t + moments.follow } };
}
