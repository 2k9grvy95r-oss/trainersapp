import assert from "node:assert/strict";
import { test } from "node:test";
import { buildAnimation, moves, type AnimPath } from "../exercise-animation.ts";
import { buildTimeline } from "./timeline.ts";

const card = (...rows: [player: string, stroke: string, direction: string | null][]): AnimPath[] =>
  rows.map(([player, stroke, direction], i) => ({ section: null, step: i + 1, player, stroke, direction, parsed: true }));

test("each hand gets the stroke that follows it", () => {
  assert.deepEqual(moves("rughand of voorhand topspin"), ["topspin", "topspin"]);
  assert.deepEqual(moves("voorhand topspin of rughand contra"), ["topspin", "counter"]);
  assert.deepEqual(moves("kort terugleggen"), ["short"]);
  assert.deepEqual(moves("korte opslag of lange opslag"), ["serve"]);
});

test("card 3: serve, forehand and backhand counters, repeated", () => {
  const anim = buildAnimation(card(["A", "lange opslag", "VH van B"], ["B", "voorhand contra", "VH van A"], ["A", "voorhand contra", "RH van B"], ["B", "rughand contra", "VH van A"]), 3)!;
  const { shots, parts } = buildTimeline(anim);
  assert.deepEqual(shots.slice(0, 4).map((s) => s.kind), ["serveLong", "fhCounter", "fhCounter", "bhCounter"]);
  assert.equal(parts.length, 1);
  for (let i = 1; i < shots.length; i++) {
    assert.equal(shots[i - 1].next, shots[i].c, "the ball arrives where it is hit");
    assert.ok(Math.abs(shots[i].t - shots[i - 1].t - shots[i - 1].d) < 1e-9);
  }
});

test("short balls are played stepping in, a repeated serve starts a new rally, defence stands back", () => {
  const anim = buildAnimation(card(["A", "korte opslag", "RH van B (kort)"], ["B", "kort terugleggen", "VH van A (kort)"], ["A", "voorhand flip", "VH van B"], ["B", "voorhand topspin", "RH van A"], ["A", "rughand verdediging", "VH van B"], ["B", "voorhand smash", "VH van A"]), 1)!;
  const { shots, parts } = buildTimeline(anim);
  assert.deepEqual(shots.slice(0, 3).map((s) => [s.kind, s.stepIn]), [["serveShort", false], ["bhPush", true], ["fhFlick", true]]);
  assert.ok(shots[4].c[2] > 2, "chop far from the table");
  assert.equal(parts.length, 3);
  assert.ok(shots.every((s) => (s.p === "A" ? s.c[2] > 0 : s.c[2] < 0)));
});

test("a rally without a serve is started with a ball from the other side", () => {
  const anim = buildAnimation(card(["B", "rughand contra", "RH van A"], ["A", "rughand contra", "RH van B"]), null)!;
  const first = buildTimeline(anim).shots[0];
  assert.ok(first.feed && first.feed.c[2] > 0 && !first.own);
});
