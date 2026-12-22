import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync } from "node:fs";
import { momentsOf } from "./exercise-3d/strokes.ts";
import { buildStroke } from "./exercise-3d/timeline.ts";
import { PHASES, pictureOf, shownOf, STROKES, strokesOf } from "./technique.ts";

test("strokes on a card are recognised", () => {
  assert.deepEqual(strokesOf(["voorhand topspin", "rughand block", "korte opslag"]), ["fhTopspin", "bhBlock", "serve"]);
  assert.deepEqual(strokesOf(["rughand of voorhand topspin"]), ["fhTopspin", "bhTopspin"]);
  assert.deepEqual(strokesOf(["rughand contra of voorhand topspin"]), ["bhCounter", "fhTopspin"]);
  assert.deepEqual(strokesOf(["voorhand topspin of voorhand smash", "kort terugleggen", null]), ["fhTopspin", "fhPush", "bhPush", "smash"]);
  assert.deepEqual(strokesOf(["vrij spel (punt uitspelen)"]), []);
});

test("every stroke has its pictures and a ball that suits it", () => {
  for (const { kind, stepIn = false } of STROKES.flatMap(shownOf)) {
    for (const p of PHASES) assert.ok(existsSync(`public${pictureOf(kind, p)}`), `${kind} ${p}`);
    const m = momentsOf(kind), { shots, loop, solo } = buildStroke(kind, stepIn, m), [s] = shots;
    assert.ok(m.ready < m.back && m.back < m.contact && m.contact < m.follow, kind);
    assert.ok(s.t + m.ready > 0 && s.t + m.follow < loop && solo, kind);
    assert.equal(!!s.own, kind.startsWith("serve"), "only a serve bounces on the own side first");
    assert.ok(s.own ? !s.feed : s.feed && s.feed.d < s.t, `${kind}: the ball comes in time`);
    assert.equal(s.c[2] < 1.37, stepIn, `${kind}: above the table only when stepping in`);
  }
});
