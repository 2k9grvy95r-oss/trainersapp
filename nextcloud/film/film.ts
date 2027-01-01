// The film of an exercise in Club: the ball paths on the card, played by two players in 3D or drawn from above.
// The same rally as in the app (src/lib/exercise-animation.ts); the page around it is plain DOM. Build: see build.mjs.
import { FEET, NET_Y, TABLE, T, animatableSections, ballAt, buildAnimation, elbow, own, playerState, turnPt, type AnimPath, type Animation, type Player } from "../../src/lib/exercise-animation";
import type { View } from "../../src/lib/exercise-3d/scene";

type H = (tag: string, props?: Record<string, unknown>, ...kids: unknown[]) => HTMLElement;
type Lib3d = typeof import("./film3d").lib;
declare global {
  interface Window { ttcFilm: unknown; ttcFilm3d?: Lib3d }
  function $t(text: string | TemplateStringsArray, ...values: unknown[]): string;
}
const here = document.currentScript as HTMLScriptElement;
const BLUE = "#0a4fc4", GREY = "#94a3b8";

/** "1. A: lange opslag → VH van B", with "Variant II:" above the lines of an alternative; as in scripts/import/import_exercises.py. */
function paths(text: string): AnimPath[] {
  const out: AnimPath[] = [];
  let section: string | null = null;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    const head = /^\s*Variant\s+(I{1,3}|IV)\s*:\s*$/.exec(line);
    if (head) { section = head[1]; continue; }
    const m = /^\s*(\d+)\.\s*(?:([AB]):\s*)?(.+?)\s*(?:→\s*(.+?))?\s*$/.exec(line);
    out.push(m ? { section, step: Number(m[1]), player: m[2] ?? null, stroke: m[3], direction: m[4] ?? null, parsed: true } : { section, step: null, player: null, stroke: null, direction: null, parsed: false });
  }
  return out;
}
const from = (repeat?: string) => Number(/balweg\s+(\d+)/.exec(repeat ?? "")?.[1]) || null;
const can = (text?: string, repeat?: string) => !!text && animatableSections(paths(text), from(repeat)).length > 0;

function shape(anim: Animation, p: Player, t: number): string {
  const st = playerState(anim, p, t), [x, y] = st.pos, up = p === "A", sh = own(p, turnPt([12, 0], st.turn)), S: [number, number] = [x + sh[0], y + sh[1]], [E, W] = elbow(S, st.bat, 11, 12, st.pos);
  const feet = (["L", "R"] as const).map((f, i) => { const l = own(p, FEET[f]); return `<ellipse cx="${st.feet[i][0] + l[0]}" cy="${st.feet[i][1] + l[1]}" rx="3.2" ry="4.6" fill="#475569"/>`; }).join("");
  const word = (dy: number, fill: string, text: string) => `<text x="${x}" y="${y + dy}" text-anchor="middle" font-size="8" font-weight="800" fill="${fill}">${text}</text>`;
  return `${feet}<polyline points="${S} ${E} ${W}" fill="none" stroke="#334155" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
<ellipse rx="15" ry="6.5" fill="${up ? "#1e293b" : BLUE}" transform="translate(${x} ${y}) rotate(${(up ? 0 : 180) + st.turn})"/><circle cx="${x}" cy="${y + (up ? 1 : -1)}" r="6.5" fill="#fde7d4" stroke="#334155"/>${word(up ? 4 : 2.5, "#111827", p)}
<circle cx="${st.bat[0]}" cy="${st.bat[1]}" r="4.6" fill="${st.kind === "BH" ? "#111827" : "#dc2626"}" stroke="#111827" stroke-width=".8"/>${Math.abs(st.ph) < 0.3 ? word(up ? 24 : -17, BLUE, st.kind === "BH" ? "RH" : "VH") : ""}`;
}

const stepAt = (anim: Animation, t: number) => anim.shots.reduce((cur, s) => (s.t <= t ? s : cur), anim.shots[0]);

/** The table from above at one moment. Only numbers and fixed words go in, nothing that somebody typed. */
function table(anim: Animation, t: number): string {
  const cur = stepAt(anim, t), [bx, by, bh] = t < 0 ? [cur.contact[0], cur.contact[1], 0.35] : ballAt(cur, Math.max(0, Math.min(1, (t - cur.t) / T))), near = Math.hypot(bx - cur.land[0], by - cur.land[1]);
  const { x, y, w, h } = TABLE, word = (a: number, b: number, s: string, big = false) => `<text x="${a}" y="${b}" font-size="${big ? 16 : 7}" font-weight="${big ? 700 : 600}" fill="${big ? "#111827" : GREY}">${s}</text>`;
  const arrows = anim.arrows.map((a) => {
    const on = a.n === cur.n, [ax, ay] = a.from, [cx, cy] = a.to, len = Math.hypot(cx - ax, cy - ay) || 1;
    return `<line x1="${ax}" y1="${ay}" x2="${cx}" y2="${cy}" stroke="${on ? BLUE : "#cbd5e1"}" stroke-width="${on ? 2.2 : 1.4}" marker-end="url(#film-${on ? "on" : "off"})"/><text x="${ax + (cx - ax) * 0.25 + ((cy - ay) / len) * 8}" y="${ay + (cy - ay) * 0.25 - ((cx - ax) / len) * 8 + 4}" text-anchor="middle" font-size="10" font-weight="700" fill="${on ? BLUE : GREY}">${a.n}</text>`;
  }).join("");
  return `<defs>${[["off", GREY], ["on", BLUE]].map(([id, c]) => `<marker id="film-${id}" viewBox="0 0 10 10" refX="8" refY="5" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" orient="auto"><path d="M0 0 10 5 0 10z" fill="${c}"/></marker>`).join("")}</defs>
<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#fff" stroke="#111827" stroke-width="1.6"/><line x1="100" x2="100" y1="${y}" y2="${y + h}" stroke="#cbd5e1" stroke-width=".8"/><line x1="${x - 20}" x2="${x + w + 20}" y1="${NET_Y}" y2="${NET_Y}" stroke="#111827" stroke-width="2.4"/>
${word(12, NET_Y - 30, "B", true)}${word(12, NET_Y + 42, "A", true)}${word(x + 4, y + 10, "VH")}${word(x + w - 14, y + 10, "RH")}${word(x + 4, y + h - 4, "RH")}${word(x + w - 14, y + h - 4, "VH")}${arrows}${shape(anim, "A", t)}${shape(anim, "B", t)}
${near < 10 ? `<circle cx="${cur.land[0]}" cy="${cur.land[1]}" r="${9 - near * 0.5}" fill="none" stroke="#f97316" stroke-width="1.2"/>` : ""}<ellipse cx="${bx}" cy="${by}" rx="3" ry="1.6" fill="#0003"/><circle cx="${bx}" cy="${by - bh * 10}" r="${3.2 + bh * 1.4}" fill="#f97316" stroke="#fff" stroke-width=".8"/>`;
}

// The 3D part is large, so a phone gets it only when somebody looks at a film.
let loading: Promise<Lib3d> | null = null;
const lib3d = () => (loading ??= new Promise<Lib3d>((ok, no) => {
  const s = document.createElement("script");
  s.src = here.src.replace("film.js", "film3d.js");
  s.nonce = here.nonce || document.querySelector<HTMLScriptElement>("script[nonce]")?.nonce || "";
  s.onload = () => ok(window.ttcFilm3d!);
  s.onerror = () => no(new Error("film3d.js"));
  document.head.append(s);
}).then(async (lib) => { await lib.loadHuman(); return lib; }).catch((e) => { loading = null; throw e; }));

/** Opens the film in a window of its own. */
function open(h: H, title: string, text: string, repeat?: string) {
  const all = paths(text), again = from(repeat), sections = animatableSections(all, again);
  let section = sections[0], anim = buildAnimation(all, again, section)!, mode: "3d" | "flat" = "3d", view: View | null = "auto", speed = 1, clock = 0, last = 0, id = 0, turn = 0, step = 0, stale = true;
  let playing = !matchMedia("(prefers-reduced-motion: reduce)").matches, scene: ReturnType<Lib3d["createScene"]> | null = null, loop3d = 1, watch: ResizeObserver | null = null;
  const stage = h("div", { class: "film-stage" }), list = h("ol", { class: "film-steps" }), play = h("button", { type: "button", class: "film-play", onclick: () => { playing = !playing; label(); } });
  const label = () => { play.textContent = playing ? $t("Pauze") : $t("Afspelen"); };
  const choice = <V,>(name: string, options: [V, string][], now: () => V | null, pick: (v: V) => void) => {
    const buttons = options.map(([v, text]) => h("button", { type: "button", onclick: () => { pick(v); show(); } }, text)), show = () => buttons.forEach((b, i) => b.setAttribute("aria-pressed", String(options[i][0] === now())));
    show();
    return { el: h("div", { class: "film-choice", role: "group", "aria-label": name }, buttons), show };
  };
  const views = choice<View>($t("Camera"), [["auto", $t("Camera draait")], ["behind", $t("Achter A")], ["side", $t("Opzij")], ["top", $t("Van boven")]], () => view, (v) => { view = v; scene?.setView(v); stale = true; });
  const modes = choice<"3d" | "flat">($t("Beeld"), [["3d", $t("3D-spelers")], ["flat", $t("2D van boven")]], () => mode, (m) => { mode = m; start(); });
  const stop3d = () => { watch?.disconnect(); watch = null; scene?.dispose(); scene = null; };
  const steps = () => { list.replaceChildren(...anim.steps.map((n) => { const p = all.find((x) => x.section === section && x.step === n)!; return h("li", { "data-n": n }, `${n}. ${p.player}: ${p.stroke} → ${p.direction}`); })); step = 0; };
  const start = async () => {
    const mine = ++turn;
    stop3d(); clock = 0; step = 0; stale = true;
    views.el.hidden = mode === "flat";
    if (mode === "flat") {
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      for (const [k, v] of [["viewBox", "0 0 200 300"], ["role", "img"], ["aria-label", $t`Filmpje van ${title}`]]) svg.setAttribute(k, v);
      return stage.replaceChildren(svg);
    }
    stage.replaceChildren(h("p", { role: "status" }, $t("Het filmpje wordt geladen…")));
    try {
      const lib = await lib3d();
      if (mine !== turn) return;
      const canvas = h("canvas", { role: "img", "aria-label": $t`Filmpje van ${title}` }) as HTMLCanvasElement, line = lib.buildTimeline(anim);
      stage.replaceChildren(canvas);
      const s = lib.createScene(canvas, line);
      scene = s; loop3d = line.loop;
      s.onFree = () => { view = null; views.show(); };
      s.onChange = () => { stale = true; };
      if (view) s.setView(view);
      const size = () => { if (canvas.clientWidth) { s.resize(canvas.clientWidth, canvas.clientHeight, Math.min(devicePixelRatio, 2)); stale = true; } };
      watch = new ResizeObserver(size); watch.observe(canvas); size();
    } catch (e) {
      console.warn("3D", e);
      if (mine !== turn) return;
      modes.el.hidden = true; mode = "flat"; start(); // this device cannot show it
    }
  };
  const frame = (now: number) => {
    const dt = Math.min(0.05, last ? (now - last) / 1000 : 0), svg = mode === "flat" ? stage.querySelector("svg") : null;
    last = now;
    if ((svg || scene) && (playing || stale)) {
      if (playing) clock = (clock + dt * speed) % (svg ? anim.loop : loop3d);
      stale = false;
      if (svg) svg.innerHTML = table(anim, clock - 0.4); else scene!.render(clock);
      const n = svg ? stepAt(anim, clock - 0.4).n : scene!.step(clock);
      if (n !== step) { step = n; for (const li of list.children) li.toggleAttribute("data-now", li.getAttribute("data-n") === String(n)); }
    }
    id = requestAnimationFrame(frame);
  };
  const d = h("dialog", { class: "run film", "aria-label": $t`Filmpje van ${title}` }, h("div", { class: "run-in" }, h("div", { class: "run-top" }, h("span", {}, title), h("button", { type: "button", onclick: () => d.close() }, $t("Sluiten"))),
    modes.el, sections.length > 1 && choice<string | null>($t("Alternatief"), sections.map((s) => [s, $t`Alternatief ${s ?? "-"}`]), () => section, (s) => { section = s; anim = buildAnimation(all, again, s)!; steps(); start(); }).el,
    stage, views.el, h("div", { class: "film-choice" }, play, choice($t("Snelheid"), [[0.5, $t("Traag")], [1, $t("Normaal")], [1.8, $t("Snel")]], () => speed, (v) => { speed = v; }).el), list,
    h("p", { class: "run-hint" }, $t("Beide spelers zijn rechtshandig. Rood batje is voorhand, zwart batje is rughand.")))) as HTMLDialogElement;
  d.addEventListener("close", () => { turn++; cancelAnimationFrame(id); stop3d(); d.remove(); });
  document.body.append(d);
  d.showModal();
  label(); steps(); start();
  id = requestAnimationFrame(frame);
}
window.ttcFilm = { can, open };
