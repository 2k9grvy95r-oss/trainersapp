import { test } from "node:test";
import assert from "node:assert/strict";
import { centsInput, parseCents } from "./money.ts";

test("amounts with a comma or a dot as decimal sign", () => {
  assert.equal(parseCents("12,50"), 1250);
  assert.equal(parseCents("12.5"), 1250);
  assert.equal(parseCents("0,30"), 30);
  assert.equal(parseCents("40"), 4000);
  assert.equal(parseCents("-3,20"), -320);
});

test("a thousands separator never makes an amount 1000 times smaller", () => {
  assert.equal(parseCents("1.250"), 125000);
  assert.equal(parseCents("1.250,50"), 125050);
  assert.equal(parseCents("1,250.50"), 125050);
  assert.equal(parseCents("1 250,50"), 125050);
  assert.equal(parseCents("12.345.678,90"), 1234567890);
  assert.equal(parseCents("0.250"), 25);
});

test("what is not an amount is refused", () => {
  for (const v of ["", "abc", "12,5,0", "1.25.0", ",", "1e5"]) assert.ok(Number.isNaN(parseCents(v)), v);
});

test("an amount comes back the same from an input field", () => {
  for (const c of [0, 5, 1250, 125000, 125050]) assert.equal(parseCents(centsInput(c)), c);
  assert.equal(centsInput(null), "");
});
