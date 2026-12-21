import type { MatchView } from "@/lib/tournament/engine.ts";

export type BracketLabels = {
  winner: string; toPlay: string; bye: string; walkover: string; swipe: string;
  winnerOf: (n: number) => string; playing: (table: number) => string;
};

// Bracket lines and boxes; class names start with "bk-" so they do not clash with other pages.
const CSS = `
.bk-wrap { overflow-x: auto; padding: 4px 2px 10px; -webkit-overflow-scrolling: touch; }
.bk { display: flex; min-width: min-content; --gap: 20px; --line: #c5ccd6; }
.bk-round { display: flex; flex-direction: column; width: 256px; flex: none; }
.bk-round.champ { width: 190px; }
.bk-title { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .05em; color: #64748b; text-align: center; padding: 0 var(--gap) 8px; }
.bk-slots { flex: 1; display: flex; flex-direction: column; }
.bk-slot { flex: 1; display: flex; flex-direction: column; justify-content: center; position: relative; padding: 6px var(--gap); }
.bk-round.first .bk-slot { padding-left: 0; }
.bk-round:not(.champ) .bk-slot::after { content: ""; position: absolute; right: 0; width: var(--gap); border-color: var(--line); border-style: solid; border-width: 0; }
.bk-round:not(.champ) .bk-slot:nth-child(odd)::after { top: 50%; bottom: 0; border-top-width: 2px; border-right-width: 2px; border-top-right-radius: 6px; }
.bk-round:not(.champ) .bk-slot:nth-child(even)::after { top: 0; bottom: 50%; border-bottom-width: 2px; border-right-width: 2px; border-bottom-right-radius: 6px; }
.bk-round:not(.champ) .bk-slot:only-child::after { top: 50%; bottom: auto; border-width: 2px 0 0; border-radius: 0; }
.bk-round:not(.first) .bk-slot::before { content: ""; position: absolute; left: 0; top: 50%; width: var(--gap); border-top: 2px solid var(--line); }
.bk-m { position: relative; background: #fff; border: 1px solid var(--line); border-radius: 10px; font-size: 13.5px; box-shadow: 0 1px 2px rgb(15 23 42 / .06); overflow: hidden; text-align: left; width: 100%; }
button.bk-m { cursor: pointer; font: inherit; color: inherit; padding: 0; }
button.bk-m:hover { border-color: var(--color-brand); }
.bk-m.playing { border-color: #d97706; box-shadow: 0 0 0 3px rgb(217 119 6 / .15); }
.bk-m.bye { opacity: .6; box-shadow: none; border-style: dashed; }
.bk-no { position: absolute; top: -1px; left: -1px; font-size: 10px; color: #64748b; background: #f1f3f6; border-bottom-right-radius: 6px; padding: 0 5px; line-height: 15px; }
.bk-p { display: flex; align-items: center; gap: 6px; padding: 6px 0 6px 10px; min-height: 32px; }
.bk-m:not(.bye) .bk-p:first-of-type { padding-top: 12px; }
.bk-p + .bk-p { border-top: 1px solid #e5e9ef; }
.bk-name { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.bk-rank { font-size: 11px; color: #64748b; }
.bk-score { min-width: 30px; align-self: stretch; display: grid; place-items: center; font-weight: 700; font-variant-numeric: tabular-nums; background: #f4f6f9; color: #64748b; margin: -6px 0; }
.bk-m:not(.bye) .bk-p:first-of-type .bk-score { margin-top: -12px; }
.bk-p.won .bk-name { font-weight: 700; }
.bk-p.won .bk-score { background: var(--color-brand); color: #fff; }
.bk-p.lost .bk-name { color: #64748b; }
.bk-m.bye .bk-p { padding-right: 10px; }
.bk-p.empty .bk-name { color: #a2a9b5; font-style: italic; }
.bk-foot { font-size: 11.5px; color: #64748b; border-top: 1px solid #e5e9ef; padding: 3px 10px; background: #fafbfc; }
.bk-foot.playing { background: #fef3c7; color: #b45309; font-weight: 600; }
.bk-champ { border: 2px solid #e0b93b; background: linear-gradient(180deg, #fff9e6, #fff); border-radius: 12px; padding: 12px; text-align: center; display: flex; flex-direction: column; gap: 2px; }
.bk-champ .cup { font-size: 26px; }
.bk-champ.open { border: 2px dashed var(--line); background: #fff; color: #64748b; }
.bk-third { margin-top: 12px; width: 236px; }
.bk-hint { display: none; font-size: 12px; color: #64748b; margin-bottom: 6px; }
@media (max-width: 640px) { .bk { --gap: 14px; } .bk-round, .bk-third { width: 200px; } .bk-round.champ { width: 150px; } .bk-hint { display: block; } }
@media print { .bk-wrap { overflow: visible; } .bk-m { box-shadow: none; } }
`;

const setsWon = (m: MatchView): [number, number] | null => {
  if (m.status !== "done" || m.walkover || !m.sets.length) return null;
  const a = m.sets.filter(([x, y]) => x > y).length;
  return [a, m.sets.length - a];
};

/**
 * The knockout of one series as a bracket: one column per round, lines joining each pair of matches
 * to the match they feed into, the winner after the final and the kleine finale under it.
 * With `onOpen` every match is a button (to enter or change the result).
 */
export function TournamentBracket({ matches, labels, onOpen }: { matches: MatchView[]; labels: BracketLabels; onOpen?: (m: MatchView) => void }) {
  const ko = matches.filter((m) => m.round && m.round > 1);
  if (!ko.length) return null;
  const third = matches.find((m) => m.round === 1);
  const rounds = [...new Set(ko.map((m) => m.round!))].sort((a, b) => b - a);
  const first = rounds[0];
  const feeder = (m: MatchView, n: 1 | 2) => ko.find((f) => f.round === m.round! * 2 && f.position === m.position! * 2 + n - 1);

  const side = (m: MatchView, n: 1 | 2, bye: boolean) => {
    const p = n === 1 ? m.player1 : m.player2;
    const id = n === 1 ? m.player1_id : m.player2_id;
    const won = !bye && !!m.winner_id && m.winner_id === id;
    const lost = !!m.winner_id && !!p && !won;
    const sc = setsWon(m);
    const mark = sc ? sc[n - 1] : m.walkover === 1 && won ? "wo" : "";
    if (!p) {
      const from = feeder(m, n);
      return <div className="bk-p empty"><span className="bk-name">{bye ? labels.bye : from ? labels.winnerOf(from.number) : ""}</span></div>;
    }
    return (
      <div className={`bk-p${won ? " won" : ""}${lost ? " lost" : ""}`}>
        <span className="bk-name" title={p.club ?? ""}>{p.name}</span>
        <span className="bk-rank">{p.ranking}</span>
        {!bye && <span className="bk-score">{mark}</span>}
      </div>
    );
  };

  const box = (m: MatchView) => {
    const bye = m.walkover === 2 || (m.round === first && (!m.player1 || !m.player2) && m.status === "done");
    const cls = ["bk-m", bye ? "bye" : "", m.status === "playing" ? "playing" : "", m.status === "done" ? "done" : ""].filter(Boolean).join(" ");
    const body = (
      <>
        {!bye && <span className="bk-no">{m.number}</span>}
        {side(m, 1, bye)}
        {side(m, 2, bye)}
        {!bye && m.status === "playing" && <div className="bk-foot playing">{labels.playing(m.table_no ?? 0)}</div>}
        {!bye && m.status === "done" && !m.walkover && <div className="bk-foot">{m.sets.map(([a, b]) => `${a}-${b}`).join(", ")}</div>}
        {!bye && m.walkover === 1 && <div className="bk-foot">{labels.walkover}</div>}
      </>
    );
    return onOpen && !bye && m.player1 && m.player2
      ? <button type="button" className={cls} onClick={() => onOpen(m)}>{body}</button>
      : <div className={cls}>{body}</div>;
  };

  const final = ko.find((m) => m.round === 2);
  const champ = final?.winner_id ? (final.winner_id === final.player1_id ? final.player1 : final.player2) : null;
  return (
    <div>
      <style>{CSS}</style>
      {rounds.length > 1 && <div className="bk-hint">{labels.swipe}</div>}
      <div className="bk-wrap">
        <div className="bk">
          {rounds.map((r, i) => (
            <div key={r} className={`bk-round${i === 0 ? " first" : ""}`}>
              <div className="bk-title">{ko.find((m) => m.round === r)!.stage}</div>
              <div className="bk-slots">
                {ko.filter((m) => m.round === r).sort((a, b) => a.position! - b.position!).map((m) => <div key={m.id} className="bk-slot">{box(m)}</div>)}
              </div>
            </div>
          ))}
          <div className="bk-round champ">
            <div className="bk-title">{labels.winner}</div>
            <div className="bk-slots">
              <div className="bk-slot">
                <div className={`bk-champ${champ ? "" : " open"}`}>
                  {champ ? <><span className="cup">🏆</span><b>{champ.name}</b><span className="text-xs text-slate-500">{champ.club}</span></> : labels.toPlay}
                </div>
              </div>
            </div>
          </div>
        </div>
        {third && (
          <div className="bk-third">
            <div className="bk-title" style={{ textAlign: "left", paddingLeft: 0 }}>{third.stage}</div>
            {box(third)}
          </div>
        )}
      </div>
    </div>
  );
}
