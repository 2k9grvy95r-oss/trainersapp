// Help for whoever umpires in live scoring: who serves, who receives and when to change ends, all from the
// score. Rules of the game (KBTTB 2024) 2.13: two serves each, one each from 10-10; the side that served
// first in a set receives first in the next one; change of ends after every set and at 5 points in the last
// possible set. In doubles the receiver serves next, to the partner of the previous server (2.13.4 - 2.13.6).

export type Side = "w" | "l"; // our side, the other side: the letters of the points
export type Who = 0 | 1; // first name or partner; always 0 in singles
export type Service = { side: Side; server: Who; receiver: Who };
export type ServiceNotes = {
  doubles: boolean;
  /** Who serves first in the first set, null while nobody chose. */
  first: Side | null;
  /** Doubles: per set who of the serving pair starts ("01" = partner starts set 2). Missing = the first name. */
  servers: string;
  /** Doubles: who of the other pair receives first in the first set. */
  receiver: Who;
};

const other = (s: Side): Side => (s === "w" ? "l" : "w");
const flip = (w: Who): Who => (w === 0 ? 1 : 0);
/** Number of changes of service after n points in a set. */
const turnOf = (n: number) => (n < 20 ? Math.floor(n / 2) : 10 + (n - 20));

/** The points of the set in progress, and how many sets are done. */
function currentSet(points: string, bestOf: number) {
  const need = Math.floor(bestOf / 2) + 1;
  let us = 0;
  let them = 0;
  let done = 0;
  const won = { w: 0, l: 0 };
  let start = 0;
  for (let i = 0; i < points.length; i++) {
    if (points[i] === "w") us++;
    else them++;
    if (Math.max(us, them) >= 11 && Math.abs(us - them) >= 2) {
      won[us > them ? "w" : "l"]++;
      done++;
      us = 0;
      them = 0;
      start = i + 1;
      if (Math.max(won.w, won.l) >= need) return { done, points: "", finished: true };
    }
  }
  return { done, points: points.slice(start), finished: false };
}

type Turn = { side: Side; who: Who };

/** The order of service at the start of a set in doubles: everybody serves to the next one. */
function orderOfSet(set: number, n: ServiceNotes): Turn[] {
  const side = set % 2 === 0 ? n.first! : other(n.first!);
  const server: Who = n.servers[set] === "1" ? 1 : 0;
  let receiver = n.receiver;
  if (set > 0) {
    // The first receiver is the one who served to this server in the previous set.
    const before = orderOfSet(set - 1, n);
    const at = before.findIndex((x) => x.side === side && x.who === server);
    receiver = before[(at + 3) % 4].who;
  }
  return [{ side, who: server }, { side: other(side), who: receiver }, { side, who: flip(server) }, { side: other(side), who: flip(receiver) }];
}

/** Who serves the next point. null: nobody chose who starts, or the game is over. */
export function serviceAt(points: string, bestOf: number, n: ServiceNotes): Service | null {
  if (!n.first) return null;
  const cur = currentSet(points, bestOf);
  if (cur.finished) return null;
  const turn = turnOf(cur.points.length);
  if (!n.doubles) {
    const start = cur.done % 2 === 0 ? n.first : other(n.first);
    return { side: turn % 2 === 0 ? start : other(start), server: 0, receiver: 0 };
  }
  let order = orderOfSet(cur.done, n);
  let from = 0;
  const five = cur.done === bestOf - 1 ? pointsUntilFive(cur.points) : null;
  if (five !== null) {
    // At 5 points in the last possible set the pair that receives next changes its order.
    from = turnOf(five);
    const [server, receiver] = [order[from % 4], order[(from + 1) % 4]];
    order = [server, { ...receiver, who: flip(receiver.who) }, { ...server, who: flip(server.who) }, receiver];
  }
  const [server, receiver] = [order[(turn - from) % 4], order[(turn - from + 1) % 4]];
  return { side: server.side, server: server.who, receiver: receiver.who };
}

/** After how many points of this set one side had 5, null while nobody has. */
function pointsUntilFive(set: string): number | null {
  const n = { w: 0, l: 0 };
  for (let i = 0; i < set.length; i++) if (++n[set[i] as Side] === 5) return i + 1;
  return null;
}

/** Change ends now? "set": a new set starts. "five": one side just reached 5 in the last possible set. */
export function changeEnds(points: string, bestOf: number): "set" | "five" | null {
  const cur = currentSet(points, bestOf);
  if (cur.finished) return null;
  if (cur.points === "") return cur.done > 0 ? "set" : null;
  return cur.done === bestOf - 1 && pointsUntilFive(cur.points) === cur.points.length ? "five" : null;
}

/** The set that is about to start (0 = the first), null when points are already played in it. */
export function startingSet(points: string, bestOf: number): number | null {
  const cur = currentSet(points, bestOf);
  return cur.finished || cur.points !== "" ? null : cur.done;
}

/** The side that serves first in a set. */
export const firstOfSet = (set: number, first: Side): Side => (set % 2 === 0 ? first : other(first));

export const TIMEOUT_SECONDS = 60;
/** Seconds left of a time-out, 0 when it is over. */
export const timeoutLeft = (startedAt: string, now: number) =>
  Math.min(TIMEOUT_SECONDS, Math.max(0, Math.ceil(TIMEOUT_SECONDS - (now - Date.parse(startedAt)) / 1000)));
