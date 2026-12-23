import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { nextDate } from "./federation-dates.ts";
import { RULES } from "./rules.ts";
import { countTill } from "./till.ts";

test("a fixed date comes back every year, today included", () => {
  assert.equal(nextDate({ month: 5, day: 31 }, "2027-05-31"), "2027-05-31");
  assert.equal(nextDate({ month: 5, day: 31 }, "2027-06-01"), "2028-05-31");
  assert.equal(nextDate({ month: 12, day: 31 }, "2026-12-23"), "2026-12-31");
});

test("every date in the database has a text in all languages and an existing rule", () => {
  const sql = readFileSync("supabase/migrations/20261223160000_club_year_and_money.sql", "utf8");
  const rows = [...sql.matchAll(/^ {2}\('([a-z_]+)', \d+, \d+, (?:'VTTL'|null), '(\w+)', (?:true|false), \d+\)/gm)];
  assert.equal(rows.length, 8);
  for (const [, key, rule] of rows) {
    assert.ok(RULES.some((r) => r.key === rule), rule);
    for (const lang of ["nl", "fr", "en"]) assert.ok(JSON.parse(readFileSync(`messages/${lang}.json`, "utf8")).notifications.fed[key], `${lang} ${key}`);
  }
});

test("the till: coins and notes add up", () => {
  assert.equal(countTill({ "20000": 1, "1000": 3, "50": 7, "5": 2 }), 20000 + 3000 + 350 + 10);
  assert.equal(countTill({ "1000": -1, "500": 1.5, "3": 4, "200": Number.NaN }), 0);
});
