import type { Drawing, Phase, Pt } from "@/lib/technique";

const FLOOR = 178;
const X = -72;
const px = (p: Pt) => `${(p[0] - X).toFixed(1)},${(FLOOR - p[1]).toFixed(1)}`;
const cx = (v: number) => (v - X).toFixed(1);
const cy = (v: number) => (FLOOR - v).toFixed(1);

function Limb({ points, width, className }: { points: Pt[]; width: number; className: string }) {
  return <polyline points={points.map(px).join(" ")} fill="none" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" className={className} />;
}
function between(a: Pt, b: Pt, k: number): Pt {
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
}
function Shoe({ at, className }: { at: Pt; className: string }) {
  return <path d={`M${px([at[0] - 6, at[1]])} L${px([at[0] - 6, at[1] + 7])} L${px([at[0] + 4, at[1] + 8])} Q${px([at[0] + 15, at[1] + 5])} ${px([at[0] + 15, at[1]])} Z`} className={className} />;
}

// One moment of a stroke. On the picture of the contact the ball and the way of the bat are drawn too.
export function TechniqueFigure({ drawing, phase, id: name, label }: { drawing: Drawing; phase: Phase; id: string; label: string }) {
  const f = drawing.figures[phase];
  const s = Math.sin((f.lean * Math.PI) / 180), c = Math.cos((f.lean * Math.PI) / 180);
  const off = (p: Pt, back: number, up = 0): Pt => [p[0] + c * back + s * up, p[1] - s * back + c * up];
  const top = between(f.shoulder, f.farShoulder, 0.5);
  const table = 62 + drawing.away;
  const contact = phase === "contact";
  const [a, m, z] = drawing.path;
  // A curve that really passes through the contact point.
  const q: Pt = [2 * m[0] - (a[0] + z[0]) / 2, 2 * m[1] - (a[1] + z[1]) / 2];
  const id = `tip-${name}-${phase}`;
  return (
    <svg viewBox="0 0 212 190" role={label ? "img" : undefined} aria-label={label || undefined} aria-hidden={!label} className="w-full">
      <defs>
        <marker id={`${id}-bat`} viewBox="0 0 8 8" refX="4" refY="4" markerWidth="3.4" markerHeight="3.4" orient="auto"><path d="M0,0 L8,4 L0,8 Z" className="fill-amber-500" /></marker>
        <marker id={`${id}-ball`} viewBox="0 0 8 8" refX="5" refY="4" markerWidth="4" markerHeight="4" orient="auto"><path d="M0,0 L8,4 L0,8 Z" className="fill-sky-600" /></marker>
      </defs>
      <line x1="4" x2="208" y1={FLOOR} y2={FLOOR} className="stroke-slate-300" strokeWidth="1.5" />
      <ellipse cx={cx((f.near[0] + f.far[0]) / 2 + 3)} cy={FLOOR} rx="42" ry="3" className="fill-slate-200" />
      {/* far arm and leg */}
      <Limb points={[f.hip, f.farKnee, [f.far[0], f.far[1] + 7]]} width={10} className="stroke-[#d9a47e]" />
      <Limb points={[f.hip, between(f.hip, f.farKnee, 0.72)]} width={17} className="stroke-slate-900" />
      <Shoe at={f.far} className="fill-slate-400" />
      <Limb points={[f.farShoulder, f.leftElbow, f.left]} width={8} className="stroke-[#d9a47e]" />
      <Limb points={[f.farShoulder, between(f.farShoulder, f.leftElbow, 0.6)]} width={12} className="stroke-teal-800" />
      {/* table */}
      <rect x={cx(table)} y={cy(76)} width="200" height="4" className="fill-[#1e5aa8]" />
      <rect x={cx(table)} y={cy(76)} width="200" height="1.3" className="fill-white" />
      <rect x={cx(table + 14)} y={cy(72)} width="4" height="72" className="fill-slate-400" />
      {/* near leg */}
      <Limb points={[f.hip, f.knee, [f.near[0], f.near[1] + 7]]} width={11} className="stroke-[#eab98f]" />
      <Limb points={[f.hip, between(f.hip, f.knee, 0.78)]} width={20} className="stroke-slate-800" />
      <Shoe at={f.near} className="fill-white stroke-slate-500" />
      {/* trunk */}
      <path
        d={`M${px(off(f.hip, -10, -4))} L${px(off(top, -14, -4))} Q${px(off(top, -12, 6))} ${px(off(top, 0, 7))} Q${px(off(top, 13, 5))} ${px(off(top, 11, -6))} L${px(off(f.hip, 10, -4))} Z`}
        className="fill-brand"
      />
      {/* neck and head */}
      <Limb points={[off(top, 1, 4), between(top, f.head, 0.7)]} width={8} className="stroke-[#eab98f]" />
      <circle cx={cx(f.head[0])} cy={cy(f.head[1])} r="10.5" className="fill-[#eab98f]" />
      <path d={`M${px([f.head[0] + 9, f.head[1] + 6])} A10.8 10.8 0 1 0 ${px([f.head[0] - 6, f.head[1] - 9])} Q${px([f.head[0] - 3, f.head[1] + 4])} ${px([f.head[0] + 9, f.head[1] + 6])} Z`} className="fill-[#4a2f1d]" />
      <circle cx={cx(f.head[0] + 6.5)} cy={cy(f.head[1] - 0.5)} r="1.1" className="fill-slate-900" />
      {contact && (
        <>
          <path d={`M${px(a)} Q${px(q)} ${px(z)}`} fill="none" className="stroke-amber-500" strokeWidth="2.5" strokeDasharray="5 4" markerEnd={`url(#${id}-bat)`} />
          <line x1={cx(drawing.incoming[0] + drawing.away * 0.2)} y1={cy(drawing.incoming[1])} x2={cx(drawing.ball[0] + 4)} y2={cy(drawing.ball[1] + 1.5)} className="stroke-slate-400" strokeWidth="1.5" strokeDasharray="2 3" />
          <line x1={cx(drawing.ball[0] + 4)} y1={cy(drawing.ball[1])} x2={cx(drawing.outgoing[0] + drawing.away * 0.2)} y2={cy(drawing.outgoing[1])} className="stroke-sky-600" strokeWidth="2" markerEnd={`url(#${id}-ball)`} />
        </>
      )}
      {/* playing arm with the bat */}
      <g transform={`rotate(${-f.bat} ${cx(f.blade[0])} ${cy(f.blade[1])})`}>
        <rect x={(f.blade[0] - X - 15).toFixed(1)} y={(FLOOR - f.blade[1] - 1.6).toFixed(1)} width="10" height="3.2" rx="1.4" className="fill-[#b07a45]" />
        <ellipse cx={cx(f.blade[0])} cy={(FLOOR - f.blade[1] + 0.9).toFixed(1)} rx="8" ry="2.6" className={drawing.backhand ? "fill-slate-900" : "fill-red-600"} />
        <ellipse cx={cx(f.blade[0])} cy={(FLOOR - f.blade[1] - 0.9).toFixed(1)} rx="8" ry="1.7" className={drawing.backhand ? "fill-red-600" : "fill-slate-900"} />
      </g>
      <Limb points={[f.shoulder, f.elbow, f.hand]} width={9} className="stroke-[#eab98f]" />
      <Limb points={[f.shoulder, between(f.shoulder, f.elbow, 0.62)]} width={13} className="stroke-teal-600" />
      <circle cx={cx(f.hand[0])} cy={cy(f.hand[1])} r="5" className="fill-[#eab98f]" />
      {drawing.held?.[phase] && <circle cx={cx(drawing.held[phase][0])} cy={cy(drawing.held[phase][1])} r="3" className="fill-white stroke-slate-700" strokeWidth="1" />}
      {contact && <circle cx={cx(drawing.ball[0])} cy={cy(drawing.ball[1])} r="3" className="fill-white stroke-slate-700" strokeWidth="1" />}
    </svg>
  );
}
