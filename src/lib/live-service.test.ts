import { test } from "node:test";
import assert from "node:assert/strict";
import { changeEnds, firstOfSet, serviceAt, startingSet, timeoutLeft, type ServiceNotes } from "./live-service.ts";

const singles: ServiceNotes = { doubles: false, first: "w", servers: "", receiver: 0 };
const rally = (n: number) => "wl".repeat(Math.ceil(n / 2)).slice(0, n); // 1-0, 1-1, 2-1, 2-2 ...
const won = "w".repeat(11);
const lost = "l".repeat(11);

test("singles: two serves each, one each from 10-10, and the other side starts the next set", () => {
  const sides = Array.from({ length: 23 }, (_, n) => serviceAt(rally(n), 5, singles)!.side).join("");
  assert.equal(sides, "wwllwwllwwllwwllwwll" + "wlw");
  assert.equal(serviceAt(won, 5, singles)!.side, "l");
  assert.equal(serviceAt(won + lost, 5, singles)!.side, "w");
  assert.equal(serviceAt("", 5, { ...singles, first: null }), null);
  assert.equal(serviceAt(won + won + won, 5, singles), null); // the game is over
  assert.equal(firstOfSet(3, "w"), "l");
});

test("doubles: the receiver serves next, to the partner of the previous server", () => {
  const n: ServiceNotes = { doubles: true, first: "w", servers: "0", receiver: 1 };
  const who = (points: string, notes = n) => {
    const s = serviceAt(points, 5, notes)!;
    const [a, b] = s.side === "w" ? ["AB", "XY"] : ["XY", "AB"];
    return `${a[s.server]}>${b[s.receiver]}`;
  };
  assert.deepEqual([0, 2, 4, 6, 8].map((k) => who(rally(k))), ["A>Y", "Y>B", "B>X", "X>A", "A>Y"]);
  assert.deepEqual([18, 19, 20, 21, 22, 23].map((k) => who(rally(k))), ["Y>B", "Y>B", "B>X", "X>A", "A>Y", "Y>B"]);
  // Set 2: the others start; the receiver is the one who served to that server in set 1 (X>A, so A served to Y, B to X).
  assert.equal(who(won), "X>B");
  assert.equal(who(won, { ...n, servers: "01" }), "Y>A");
  // Set 3: in set 2 it was X>B, B>Y, Y>A, A>X, so A receives from Y and starts to him.
  assert.equal(who(won + lost), "A>Y");
});

test("doubles, last possible set: the receiving pair changes its order at 5 points", () => {
  const n: ServiceNotes = { doubles: true, first: "w", servers: "", receiver: 0 };
  const at = (set: string) => serviceAt(set, 1, n)!;
  assert.deepEqual(at("wwww"), { side: "w", server: 1, receiver: 1 }); // B serves to Y, the third turn
  // 5-0 in the middle of that turn: B now serves to X, and X then to A.
  assert.deepEqual(at("wwwww"), { side: "w", server: 1, receiver: 0 });
  assert.deepEqual(at("wwwwwl"), { side: "l", server: 0, receiver: 0 });
  assert.deepEqual(at("wwwwwlll"), { side: "w", server: 0, receiver: 1 });
  // 5-1 at the end of a turn: the next server serves to the other player.
  assert.deepEqual(at("lwwwww"), { side: "l", server: 1, receiver: 1 });
});

test("change of ends: after a set, and at 5 in the last possible set", () => {
  assert.equal(changeEnds("", 3), null);
  assert.equal(changeEnds(won, 3), "set");
  assert.equal(changeEnds(won + "wwwww", 3), null); // not the last possible set
  const last = won + lost;
  assert.equal(changeEnds(last + "wwllwww", 3), "five");
  assert.equal(changeEnds(last + "wwllwwwl", 3), null);
  assert.equal(changeEnds(last + "wwwwwllll" + "l", 3), null); // 5-5: the ends were changed at 5-0
  assert.equal(changeEnds(won + won, 3), null); // over
  assert.equal(startingSet(won, 3), 1);
  assert.equal(startingSet(won + "l", 3), null);
});

test("a time-out lasts one minute", () => {
  const start = "2026-12-23T19:00:00.000Z";
  assert.equal(timeoutLeft(start, Date.parse(start) + 12_400), 48);
  assert.equal(timeoutLeft(start, Date.parse(start) + 90_000), 0);
  assert.equal(timeoutLeft(start, Date.parse(start) - 3_000), 60); // the clock of this phone runs behind
});
