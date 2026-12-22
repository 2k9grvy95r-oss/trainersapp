import assert from "node:assert/strict";
import { test } from "node:test";
import { matchOrder, orderKind, type OrderKind } from "./match-order.ts";

const KINDS: [OrderKind, number, number][] = [["men", 4, 16], ["three", 3, 10], ["super", 3, 6], ["cupBelgium", 3, 7], ["cupHandicap", 3, 9]];

test("order of play: everybody once against everybody, and the umpire is free", () => {
  for (const [kind, players, games] of KINDS) {
    const list = matchOrder(kind);
    assert.equal(list.length, games, kind);
    const singles = list.filter((m) => !m.double);
    assert.equal(new Set(singles.map((m) => `${m.home}-${m.away}`)).size, singles.length, kind);
    if (kind !== "super" && kind !== "cupBelgium") assert.equal(singles.length, players * players, kind);
    for (const m of singles) {
      assert.ok(m.umpire && m.umpire.position <= players, kind);
      assert.notEqual(m.umpire.position, m.umpire.side === "home" ? m.home : m.away, `${kind} ${m.n}`);
    }
    const home = singles.filter((m) => m.umpire!.side === "home").length;
    assert.ok(Math.abs(home * 2 - singles.length) <= 1, `${kind}: both teams umpire as often`);
  }
});

test("order of play: on two tables nobody has to play twice at the same time", () => {
  const men = matchOrder("men");
  for (let i = 0; i < 16; i += 2) {
    assert.notEqual(men[i].home, men[i + 1].home);
    assert.notEqual(men[i].away, men[i + 1].away);
  }
});

test("order of play: which one for which competition", () => {
  const kind = (category: Parameters<typeof orderKind>[0]["category"], division = "") => orderKind({ category, division });
  assert.equal(kind("men", "Afdeling 3A - Prov. Limburg - Heren"), "men");
  assert.equal(kind("men", "Superdivisie - Heren"), "super");
  assert.equal(kind("women"), "three");
  assert.equal(kind("youth"), "three");
  assert.equal(kind("cup", "Beker van België - Heren"), "cupBelgium");
  assert.equal(kind("cup", "Beker van Limburg - Heren"), "cupHandicap");
  assert.equal(kind("leisure"), null);
  assert.equal(orderKind({ category: "men", division: null, size: 3 }), null);
});
