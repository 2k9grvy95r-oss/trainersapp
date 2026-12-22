import assert from "node:assert/strict";
import { test } from "node:test";
import { drawing, joint, PHASES, STROKES, strokesOf } from "./technique.ts";

test("strokes on a card are recognised", () => {
  assert.deepEqual(strokesOf(["voorhand topspin", "rughand block", "korte opslag"]), ["fhTopspin", "bhBlock", "serve"]);
  assert.deepEqual(strokesOf(["rughand of voorhand topspin"]), ["fhTopspin", "bhTopspin"]);
  assert.deepEqual(strokesOf(["rughand contra of voorhand topspin"]), ["bhCounter", "fhTopspin"]);
  assert.deepEqual(strokesOf(["voorhand topspin of voorhand smash", "kort terugleggen", null]), ["fhTopspin", "fhPush", "bhPush", "smash"]);
  assert.deepEqual(strokesOf(["vrij spel (punt uitspelen)"]), []);
});

test("bones keep their length and nobody stands through the floor", () => {
  const { mid, end } = joint([0, 0], [30, 10], 29, 27, 1);
  assert.ok(Math.abs(Math.hypot(...mid) - 29) < 0.01);
  assert.ok(Math.abs(Math.hypot(end[0] - mid[0], end[1] - mid[1]) - 27) < 0.01);
  for (const s of STROKES) {
    const d = drawing(s);
    for (const p of PHASES) {
      const f = d.figures[p];
      for (const [x, y] of [f.head, f.hip, f.elbow, f.hand, f.blade, f.knee]) {
        assert.ok(x > -72 && x < 140 && y > 2 && y < 176, `${s} ${p}: ${x}, ${y}`);
      }
    }
  }
});
