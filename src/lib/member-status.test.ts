import assert from "node:assert/strict";
import { test } from "node:test";
import { ageCategory, vttlFee } from "./member-status.ts";

test("age categories of 2026-2027, first and last year of birth", () => {
  const years: [string, number, number][] = [
    ["benjamin", 2018, 2022], ["preminiem", 2016, 2017], ["miniem", 2014, 2015], ["cadet", 2012, 2013], ["junior", 2009, 2011],
    ["u19", 2007, 2008], ["senior", 1987, 2006], ["v40", 1977, 1986], ["v50", 1967, 1976], ["v60", 1962, 1966], ["v65", 1957, 1961],
    ["v70", 1952, 1956], ["v75", 1947, 1951], ["v80", 1942, 1946], ["v85", 1930, 1941],
  ];
  for (const [category, from, to] of years) {
    assert.equal(ageCategory(`${from}-01-01`, 2026), category, `${from}`);
    assert.equal(ageCategory(`${to}-12-31`, 2026), category, `${to}`);
  }
  assert.equal(ageCategory(null, 2026), null);
});

test("fee per status and age", () => {
  assert.equal(vttlFee("competition", "benjamin"), 1200);
  assert.equal(vttlFee("competition", "cadet"), 2100);
  assert.equal(vttlFee("competition", "junior"), 5100);
  assert.equal(vttlFee("competition", null), 5100);
  assert.equal(vttlFee("reserve", "senior"), 2400);
  assert.equal(vttlFee(null, "senior"), null);
});
