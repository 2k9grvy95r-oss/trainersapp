import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { bookDocument, BOOKS, ruleOfWarning, RULES, ruleSeason } from "./rules.ts";

test("every rule and book has a title and a text in all languages", () => {
  for (const lang of ["nl", "fr", "en"]) {
    const { rules, interclub } = JSON.parse(readFileSync(`messages/${lang}.json`, "utf8"));
    for (const r of RULES) assert.ok(rules[`title_${r.key}`] && rules[`text_${r.key}`], `${lang} ${r.key}`);
    for (const b of Object.keys(BOOKS)) assert.ok(rules[`book_${b}`], `${lang} ${b}`);
    assert.ok(interclub.warn_cupSquad);
  }
});

test("a red warning leads to its article, a remark to none", () => {
  assert.equal(ruleOfWarning("place", "men"), "place");
  assert.equal(ruleOfWarning("higher", "youth"), "higherOthers");
  assert.equal(ruleOfWarning("cupOther", "cup"), "cupSquad");
  assert.equal(ruleOfWarning("absent", "men"), null);
  for (const kind of ["place", "higher", "tooFew", "order", "noIndex", "recreational", "reserveLimit", "dual", "cupSquad", "cupOther"] as const) {
    for (const category of ["men", "women", "cup"] as const) assert.ok(ruleOfWarning(kind, category), kind);
  }
});

test("the document of a book: chosen, or recognised by its title", () => {
  const docs = [{ id: "a", title: "Statuten VTTL" }, { id: "b", title: "08.02_Nationale_Sportreglementen_KBTTB_2026-2027" }, { id: "c", title: "Ander" }];
  assert.equal(bookDocument("national", [], docs)?.id, "b");
  assert.equal(bookDocument("national", [{ key: "book_national", document_id: "c", page: null, checked_season: null }], docs)?.id, "c");
  assert.equal(bookDocument("cup", [], docs), null);
});

test("a season starts on 1 July", () => {
  assert.equal(ruleSeason("2027-06-30"), 2026);
  assert.equal(ruleSeason("2027-07-01"), 2027);
});
