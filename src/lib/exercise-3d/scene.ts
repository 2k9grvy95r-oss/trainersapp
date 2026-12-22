// The 3D hall: two players, table, ball with spin, and the camera. Everything is placed from the clock, so any moment can be drawn.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Human, LEN } from "./human";
export { loadHuman } from "./human";
import { feetOf, strokeAt, type Key, type Stroke } from "./strokes";
import { TOP, R, TOSS, type P3, type Shot3, type Timeline } from "./timeline";

type V = THREE.Vector3;
const v = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const ease = (f: number) => f * f * (3 - 2 * f);
const mix = (a: number, b: number, f: number) => a + (b - a) * f;

type Player = "A" | "B";
type S3 = Omit<Shot3, "c" | "land" | "next" | "own"> & { id: string; stroke: Stroke; c: V; land: V; next: V; own?: V };
const vec = (p: P3) => v(p[0], p[1], p[2]);
const idOf = (s: Shot3) => `${s.kind}${s.stepIn ? "+" : ""}`;

/** Flight of one shot: straight over the ground, a parabola in height, bounces on the table. */
function flight(s: S3, u: number, out: V) {
  // just high enough to pass the net
  const over = (a: V, b: V) => { const f = a.z / (a.z - b.z); return Math.max(0.04, (TOP + 0.1525 + R + s.net - mix(a.y, b.y, f)) / (f * (1 - f))); };
  const pts: [V, number][] = s.own ? [[s.c, 0], [s.own, 0.02], [s.land, over(s.own, s.land)], [s.next, s.up]] : [[s.c, 0], [s.land, over(s.c, s.land)], [s.next, s.up]];
  const d = pts.slice(1).map(([p], k) => Math.hypot(p.x - pts[k][0].x, p.z - pts[k][0].z) * (k === pts.length - 2 ? 1.25 : 1));
  let r = u * d.reduce((a, b) => a + b, 0);
  let k = 0;
  while (k < d.length - 1 && r > d[k]) r -= d[k++];
  const f = clamp(r / d[k]);
  out.lerpVectors(pts[k][0], pts[k + 1][0], f);
  out.y += pts[k + 1][1] * f * (1 - f);
  return out;
}

// ------------------------------------------------------------------ poses
function curve(keys: Key[], t: number): number[] {
  t = clamp(t, keys[0][0], keys[keys.length - 1][0]);
  let k = 0;
  while (k < keys.length - 2 && t > keys[k + 1][0]) k++;
  const P = (i: number) => keys[clamp(i, 0, keys.length - 1)];
  const [p0, p1, p2, p3] = [P(k - 1), P(k), P(k + 1), P(k + 2)];
  const h = p2[0] - p1[0], s = (t - p1[0]) / h, s2 = s * s, s3 = s2 * s;
  const out: number[] = [];
  for (let j = 1; j < p1.length; j++) {
    const m1 = k === 0 ? 0 : ((p2[j] - p0[j]) / (p2[0] - p0[0])) * h;
    const m2 = k + 1 === keys.length - 1 ? 0 : ((p3[j] - p1[j]) / (p3[0] - p1[0])) * h;
    out.push((2 * s3 - 3 * s2 + 1) * p1[j] + (s3 - 2 * s2 + s) * m1 + (-2 * s3 + 3 * s2) * p2[j] + (s3 - s2) * m2);
  }
  return out;
}

// ------------------------------------------------------------------ body surfaces
function gridTexture(base: string, line: string, w = 3) {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  g.fillStyle = base; g.fillRect(0, 0, 64, 64);
  g.strokeStyle = line; g.lineWidth = w * 2; g.strokeRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
/** 0 in the ready position, 1 during the stroke itself. */
const inStroke = (ph: number) => ease(clamp((ph + 0.62) / 0.34)) * (1 - ease(clamp((ph - 0.24) / 0.34)));
function reach(a: V, c: V, l1: number, l2: number, pole: V): [V, V] {
  const d = c.clone().sub(a);
  const len = clamp(d.length(), Math.abs(l1 - l2) + 0.02, l1 + l2 - 0.004);
  d.normalize();
  const end = a.clone().addScaledVector(d, len);
  const x = (l1 * l1 + len * len - l2 * l2) / (2 * len), h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  const up = pole.clone().addScaledVector(d, -pole.dot(d)).normalize();
  return [a.clone().addScaledVector(d, x).addScaledVector(up, h), end];
}
const basis = (x: V, y: V, z: V, p: V) => new THREE.Matrix4().makeBasis(x, y, z).setPosition(p);

function racket() {
  const g = new THREE.Group(); // blade centre at origin, handle along -y, forehand face +z
  const sh = new THREE.Shape();
  sh.absellipse(0, 0, 0.075, 0.08, 0, Math.PI * 2, false, 0);
  const wood = new THREE.MeshStandardMaterial({ color: "#c08a52", roughness: 0.6 });
  const blade = new THREE.Mesh(new THREE.ExtrudeGeometry(sh, { depth: 0.006, bevelEnabled: false, curveSegments: 32 }), wood);
  blade.position.z = -0.003;
  const rub = (c: string, z: number) => {
    const m = new THREE.Mesh(new THREE.ExtrudeGeometry(sh, { depth: 0.004, bevelEnabled: false, curveSegments: 32 }), new THREE.MeshStandardMaterial({ color: c, roughness: 0.45 }));
    m.scale.set(0.97, 0.97, 1); m.position.z = z; return m;
  };
  const handle = new THREE.Mesh(new THREE.CapsuleGeometry(0.013, 0.09, 4, 12), wood);
  handle.scale.x = 1.15; handle.position.y = -0.125;
  g.add(blade, rub("#e5202b", 0.003), rub("#15181d", -0.007), handle);
  g.traverse((o) => { o.castShadow = true; });
  return g;
}

class Body {
  root = new THREE.Group();
  man: Human;
  bat = racket();
  palm = v(); // free hand in world space (holds the ball before the serve)
  label: THREE.Sprite;
  constructor(public p: Player, private shots: S3[], private partAt: (t: number) => number, shirt: string, shorts: string, tag: string, hair: string, private solo = false) {
    this.man = new Human(shirt, shorts, hair);
    this.root.add(this.man.group, this.bat);
    this.bat.matrixAutoUpdate = false;
    const c = document.createElement("canvas"); c.width = c.height = 96;
    const g = c.getContext("2d")!; g.fillStyle = tag; g.beginPath(); g.arc(48, 48, 44, 0, 7); g.fill();
    g.fillStyle = "#06121a"; g.font = "800 60px system-ui, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(p, 48, 52);
    this.label = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false }));
    this.label.scale.setScalar(0.17);
    this.root.add(this.label);
  }

  update(t: number, ball: V) {
    const part = this.partAt(t), all = this.shots.filter((s) => s.rally === part), mine = all.filter((s) => s.p === this.p);
    let prev: S3 | null = null;
    for (const s of mine) if (s.t <= t) prev = s;
    const next = mine.find((s) => s.t > t) ?? null;
    const near = prev && (!next || t - prev.t < next.t - t) ? prev : next ?? prev!;
    const flip = this.p === "A" ? 1 : -1;
    const stand = (s: S3) => { const c = this.hit[s.id]; return v(s.c.x - c.x * flip, 0, s.c.z - c.z * flip); };
    // side steps between two strokes: after the follow-through, set before the backswing ends
    const spot = (s: S3, k: "L" | "R") => { const o = feetOf(s.stroke)[k]; return stand(s).add(v(o[0] * flip, 0, o[1] * flip)); };
    const base = v(), feet = { L: v(), R: v() }, lift = { L: 0, R: 0 };
    if (prev && next) {
      const p0 = stand(prev), p1 = stand(next), dist = Math.max(p0.distanceTo(p1), spot(prev, "R").distanceTo(spot(next, "R")));
      const f = clamp((t - prev.t - 0.22) / (next.t - prev.t - 0.22 - 0.3));
      const n = Math.max(1, Math.round(dist / 0.4)), lead = (p1.x - p0.x) * flip > 0 ? "R" : "L";
      const fr = { L: 0, R: 0 };
      for (const k of ["L", "R"] as const) {
        const off = k === lead ? 0 : 0.8;
        for (let j = 0; j < n; j++) {
          const g = clamp((f * 2 * n - 2 * j - off) / 1.2);
          fr[k] += ease(g) / n;
          lift[k] = Math.max(lift[k], Math.sin(Math.PI * g) * Math.min(0.06, 0.02 + dist * 0.1));
        }
        feet[k].lerpVectors(spot(prev, k), spot(next, k), fr[k]);
      }
      base.lerpVectors(p0, p1, (fr.L + fr.R) / 2);
    } else { base.copy(stand(near)); feet.L.copy(spot(near, "L")); feet.R.copy(spot(near, "R"));
      if (this.solo && near.stroke.fwd) { // short ball: show the step in with the right foot, and the step back
        const k = inStroke(t - near.t), away = (1 - k) * flip;
        feet.R.z += (feet.L.z - feet.R.z) * (1 - k); lift.R = Math.sin(Math.PI * k) * 0.05; base.z += 0.14 * away;
      }
    }

    // a light hop when the other player hits: ready to move either way
    let hop = 0;
    for (const s of all) if (s.p !== this.p) { const d = t - s.t; if (d > -0.14 && d < 0.3) hop += d < 0 ? Math.sin(((d + 0.14) / 0.14) * Math.PI) * 0.018 : -Math.sin((d / 0.3) * Math.PI) * 0.028; }
    this.place(near, t - near.t, base, feet, lift, ball, hop);
  }

  /** Where the ball meets the racket for each stroke, in the player frame: measured on the body itself. */
  hit: Record<string, V> = {};
  private grip: Record<string, Key[]> = {}; // per key pose: wrist bend and forearm rotation
  private hand = [0, 0];
  measure() {
    const flip = this.p === "A" ? 1 : -1;
    for (const s of this.shots) {
      if (s.p !== this.p || this.hit[s.id]) continue;
      const k = s.id, o = feetOf(s.stroke), at = (f: [number, number]) => v(f[0] * flip, 0, f[1] * flip);
      const still = (ph: number) => this.place(s, ph, v(), { L: at(o.L), R: at(o.R) }, { L: 0, R: 0 }, v(0, 1, -1.5 * flip), 0);
      let last = 0;
      const grip = s.stroke.keys.map(([ph], i): Key => {
        still(ph); const turn = s.stroke.turn; let r = turn && (i === 1 || i === 2) ? (turn * Math.PI) / 180 : this.hand[1];
        if (i) r = last + Math.atan2(Math.sin(r - last), Math.cos(r - last));
        last = r; return [ph, this.hand[0], r];
      });
      this.grip[k] = grip;
      this.place(s, 0, v(), { L: at(o.L), R: at(o.R) }, { L: 0, R: 0 }, v(0, 1, -1.5 * flip), 0);
      const c = v().setFromMatrixPosition(this.bat.matrix).addScaledVector(v().setFromMatrixColumn(this.bat.matrix, 2), s.stroke.back ? -0.03 : 0.03);
      this.hit[k] = v(c.x * flip, c.y, c.z * flip);
    }
  }

  private place({ id, stroke: st }: Pick<S3, "id" | "stroke">, ph: number, base: V, feet: { L: V; R: V }, lift: { L: number; R: number }, ball: V, hop: number) {
    const flip = this.p === "A" ? 1 : -1;
    const W = (x: number, y: number, z: number) => v(x * flip, y, z * flip); // player frame -> world directions
    // the stroke starts from the legs: hips first, then the chest, then the arm
    const q = curve(st.keys, ph), lead = curve(st.keys, ph + 0.05), mid = curve(st.keys, ph + 0.025);
    const O = (x: number, y: number, z: number) => W(x, y, z).add(base);
    const yaw = (mid[10] * Math.PI) / 180, hipYaw = ((lead[10] * Math.PI) / 180) * 0.6, face = flip === 1 ? 0 : Math.PI, low = clamp((0.83 - q[12]) / 0.06);
    const w = inStroke(ph);
    const pelvis = O(lead[11], q[12] + hop, 0.14 - (st.fwd ?? 0) * w);
    const chR = W(1, 0, 0).applyAxisAngle(v(0, 1, 0), yaw), chF = v(0, 1, 0).cross(chR);
    const l0 = 0.34 + 0.1 * low + (st.lean ?? 0) * w, pitch = [l0, l0 + 0.06, l0 + 0.14, l0 + 0.2, l0 + 0.25, l0 + 0.28, l0 + 0.2];
    // head: upright, eyes on the ball
    const hp = pelvis.clone().addScaledVector(chF, 0.33).add(v(0, 0.62, 0)), to = ball.clone().sub(hp);
    let turn = Math.atan2(-to.x * flip, -to.z * flip) - yaw; turn = clamp(Math.atan2(Math.sin(turn), Math.cos(turn)) * 0.85, -1.05, 1.05);
    const nod = clamp(Math.atan2(-to.y, Math.hypot(to.x, to.z)), -0.45, 0.6) * 0.6 + 0.02;
    const E = new THREE.Euler(-nod, face + yaw + turn, 0, "YXZ");
    this.man.spine(pelvis, face, hipYaw, yaw, pitch, new THREE.Quaternion().setFromEuler(E));
    this.label.position.copy(this.man.at("head", v(0, 1.75, 0))).add(v(0, 0.24, 0));
    // ---- racket arm: shoulder, elbow and wrist lead, the racket follows from the hand
    const wt = O(q[0], q[1], q[2]), N = W(q[3], q[4], q[5]).normalize();
    const shR = this.man.clav("R", wt, 0.16);
    const [elR, wrR] = reach(shR, wt, LEN.uarm, LEN.farm, W(q[7], q[8], q[9]));
    const fa = wrR.clone().sub(elR).normalize();
    // forearm rotation and wrist bend are taken from the key poses and blended as angles, so the hand never flips over
    const r1 = fa.clone().cross(elR.clone().sub(shR).cross(fa)).normalize(), r2 = fa.clone().cross(r1), grip = this.grip[id];
    let bend: number, roll: number;
    if (grip) [bend, roll] = curve(grip, ph);
    else {
      const lim = st.open && Math.abs(ph) < 0.3 ? 1.1 : 0.68; // open bat: the wrist is laid back further
      bend = lim * Math.tanh(fa.dot(N) / lim); roll = Math.atan2(N.dot(r2), N.dot(r1));
    }
    this.hand = [bend, roll];
    N.copy(fa).multiplyScalar(bend).addScaledVector(r1.multiplyScalar(Math.cos(roll)).addScaledVector(r2, Math.sin(roll)), Math.sqrt(1 - bend * bend));
    const f = v();
    f.copy(fa).addScaledVector(N, -fa.dot(N)).normalize();
    const a0 = f.clone().cross(N);
    f.multiplyScalar(Math.cos(q[6])).addScaledVector(a0, -Math.sin(q[6])); // wrist drop towards the little finger
    const th = f.clone().cross(N), TILT = 0.95;
    const up = f.clone().multiplyScalar(Math.sin(TILT)).addScaledVector(th, Math.cos(TILT)), side = up.clone().cross(N); // shakehand grip: handle runs across the palm
    const C = wrR.clone().addScaledVector(f, 0.088).addScaledVector(N, 0.024).addScaledVector(up, 0.106);
    this.bat.matrix.copy(basis(side, up, N, C));
    this.man.arm("R", shR, elR, wrR, { f, n: N }, [[0.4, 0.55, 0.3], [1.2, 1.4, 0.8], [1.3, 1.45, 0.85], [1.35, 1.45, 0.85]], [0.65, 0.25]);
    // ---- free hand
    const hl = v(q[13] * flip, q[14], q[15] * flip).applyAxisAngle(v(0, 1, 0), yaw).add(base).addScaledVector(W(1, 0, 0), q[11]), shL = this.man.clav("L", hl, 0.1);
    const [elL, wrL] = reach(shL, hl, LEN.uarm, LEN.farm, chR.clone().multiplyScalar(-0.6).add(v(0, -1, 0)).addScaledVector(chF, -0.45));
    const serve = id.startsWith("serve") ? 1 - ease(clamp((ph + 0.6) / 0.5)) : 0;
    const fd = wrL.clone().sub(elL).normalize().lerp(W(0.15, 0.05, -1), mix(0.35, 0.8, serve)).normalize();
    const pu = v(0, 1, 0).lerp(W(0.8, -0.45, 0.1), 1 - serve).normalize(); // palm up for the toss, else towards the middle
    pu.addScaledVector(fd, -pu.dot(fd)).normalize();
    const c = mix(0.32, -0.12, serve);
    this.man.arm("L", shL, elL, wrL, { f: fd, n: pu }, [[c, c, c * 0.7], [c * 1.15, c * 1.2, c], [c * 1.3, c * 1.3, c], [c * 1.4, c * 1.4, c]], [0.15, 0.1]);
    this.palm.copy(wrL).addScaledVector(fd, 0.09).addScaledVector(pu, 0.058);
    // ---- legs
    for (const k of ["R", "L"] as const) {
      const s = k === "R" ? 1 : -1;
      const hy = k === "R" ? yaw : -yaw * 0.6, heel = (hy + Math.sqrt(hy * hy + 0.01)) * 0.25 + lift[k] * 2.5;
      const an = feet[k].clone().add(W(0, LEN.ankle + lift[k] + Math.sin(heel) * 0.11, 0));
      const hip = this.man.hip(k), foot = -0.32 * s; // toes a little outwards
      const out = W(0, 0, -1).applyAxisAngle(v(0, 1, 0), foot);
      const [kn, ank] = reach(hip, an, LEN.thigh, LEN.calf, out);
      this.man.leg(k, hip, kn, ank, face + foot, heel);
    }
  }
}

// ------------------------------------------------------------------ hall
export type View = "auto" | "behind" | "side" | "top" | "front";
/** Call after loadHuman(). Needs WebGL; throws when the phone or browser cannot do it (the caller then shows the drawing from above). */
export function createScene(canvas: HTMLCanvasElement, line: Timeline) {
  const { parts, loop: LOOP, solo } = line;
  const partAt = (t: number) => Math.max(0, parts.findIndex((x) => t < x.to));
  const strokeOf = (s: Shot3) => {
    const x = strokeAt(s.kind, s.stepIn), rest = x.keys[x.keys.length - 1];
    return solo && s.own ? { ...x, keys: [[-2.4, ...rest.slice(1)] as Key, ...x.keys] } : x; // one serve over and over: begin and end the same
  };
  const shots: S3[] = line.shots.map((s) => ({ ...s, id: idOf(s), stroke: strokeOf(s), c: vec(s.c), land: vec(s.land), next: vec(s.next), own: s.own && vec(s.own) }));
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#070d14");
  scene.fog = new THREE.Fog("#070d14", 6, 14);
  const cam = new THREE.PerspectiveCamera(38, 1, 0.1, 40);
  const ctl = new OrbitControls(cam, canvas);
  ctl.enablePan = false; ctl.minDistance = 1.2; ctl.maxDistance = 11; ctl.maxPolarAngle = 1.5;
  scene.add(new THREE.HemisphereLight("#e6f1ff", "#3a4654", 1.7));
  const key = new THREE.DirectionalLight("#ffffff", 2.6); key.position.set(2.5, 5.5, 2);
  key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -0.0006; key.shadow.normalBias = 0.012;
  Object.assign(key.shadow.camera, { left: -3.6, right: 3.6, top: 3.6, bottom: -3.6, near: 1, far: 11 });
  const rim = new THREE.DirectionalLight("#bfe9ff", 1.5); rim.position.set(-4, 2.5, -3);
  scene.add(key, rim);
  const ft = gridTexture("#0b141e", "#1b3142", 1); ft.repeat.set(36, 36);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(24, 24), new THREE.MeshStandardMaterial({ map: ft, roughness: 0.9 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; scene.add(m); return m;
  };
  const blue = new THREE.MeshStandardMaterial({ color: "#0d3b4f", roughness: 0.55 }), white = new THREE.MeshStandardMaterial({ color: "#d9fbff", emissive: "#8feaf5", emissiveIntensity: 0.35 }), steel = new THREE.MeshStandardMaterial({ color: "#2a3a48", roughness: 0.5 });
  box(1.525, 0.03, 2.74, 0, TOP - 0.015, 0, blue);
  const ln = (w: number, d: number, x: number, z: number) => { box(w, 0.002, d, x, TOP + 0.0008, z, white).castShadow = false; };
  ln(0.02, 2.74, -0.7525, 0); ln(0.02, 2.74, 0.7525, 0); ln(1.525, 0.02, 0, 1.36); ln(1.525, 0.02, 0, -1.36); ln(0.005, 2.74, 0, 0);
  for (const x of [-0.6, 0.6]) for (const z of [-1.05, 1.05]) box(0.05, TOP - 0.03, 0.05, x, (TOP - 0.03) / 2, z, steel);
  const nc = document.createElement("canvas"); nc.width = nc.height = 32;
  const ng = nc.getContext("2d")!; ng.strokeStyle = "#bfeef5"; ng.lineWidth = 3; ng.strokeRect(0, 0, 32, 32);
  const nt = new THREE.CanvasTexture(nc); nt.wrapS = nt.wrapT = THREE.RepeatWrapping; nt.repeat.set(90, 7); nt.anisotropy = 8;
  const net = new THREE.Mesh(new THREE.PlaneGeometry(1.83, 0.145), new THREE.MeshBasicMaterial({ map: nt, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false }));
  net.position.set(0, TOP + 0.0725, 0); scene.add(net);
  box(1.83, 0.012, 0.008, 0, TOP + 0.1465, 0, white); box(0.02, 0.17, 0.02, -0.915, TOP + 0.07, 0, steel); box(0.02, 0.17, 0.02, 0.915, TOP + 0.07, 0, steel);

  const A = new Body("A", shots, partAt, "#0fa394", "#12202c", "#7ff0e2", "#6b4a32", !!solo), B = new Body("B", shots, partAt, "#ef7d1a", "#1b2233", "#ffd08a", "#2b221d");
  scene.add(A.root);
  if (solo) A.label.visible = false; else scene.add(B.root);
  A.measure(); B.measure();
  shots.forEach((s, i) => { s.c.y = (s.p === "A" ? A : B).hit[s.id].y; if (i && shots[i - 1].rally === s.rally) shots[i - 1].next.y = s.c.y; });
  const ball = new THREE.Mesh(new THREE.SphereGeometry(R * 1.25, 24, 16), new THREE.MeshStandardMaterial({ color: "#ffffff", emissive: "#ffffff", emissiveIntensity: 0.55 }));
  ball.castShadow = true; scene.add(ball);
  // spin: two curved arrows that turn round the ball
  const spin = new THREE.Group(), sm = new THREE.MeshBasicMaterial({ color: "#ffe066", transparent: true, opacity: 0.9 });
  for (const o of [0, Math.PI]) {
    const g = new THREE.Group(), arc = new THREE.Mesh(new THREE.TorusGeometry(0.05, 0.0035, 8, 24, 2.1), sm), tip = new THREE.Mesh(new THREE.ConeGeometry(0.011, 0.026, 10), sm);
    tip.position.set(Math.cos(2.16) * 0.05, Math.sin(2.16) * 0.05, 0); tip.rotation.z = 2.16; g.add(arc, tip); g.rotation.z = o; spin.add(g);
  }
  const spinHolder = new THREE.Group(); spinHolder.add(spin); scene.add(spinHolder);
  // trail and the whole path of the current ball
  const TR = 48, trail: THREE.Mesh[] = [];
  for (let i = 0; i < TR; i++) { const m = new THREE.Mesh(new THREE.SphereGeometry(R * 1.1 * (1 - i / TR), 8, 6), new THREE.MeshBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.16 * (1 - i / TR), depthWrite: false })); trail.push(m); scene.add(m); }
  const pathG = new THREE.BufferGeometry(); pathG.setAttribute("position", new THREE.BufferAttribute(new Float32Array(61 * 3), 3));
  const path = new THREE.Line(pathG, new THREE.LineDashedMaterial({ color: "#ffe066", dashSize: 0.05, gapSize: 0.035, transparent: true, opacity: 0.65 })); path.frustumCulled = false; scene.add(path);
  const mark = new THREE.Mesh(new THREE.RingGeometry(0.05, 0.062, 40), new THREE.MeshBasicMaterial({ color: "#ffe066", transparent: true, side: THREE.DoubleSide })); mark.rotation.x = -Math.PI / 2; scene.add(mark);

  // one stroke from close by: the way of the bat from the backswing to the end
  const focus = v();
  if (solo) {
    const pts: V[] = [];
    for (let i = 0; i <= 40; i++) { A.update(mix(solo.from, solo.to, i / 40), shots[0].c); pts.push(v().setFromMatrixPosition(A.bat.matrix)); }
    const way = new THREE.MeshBasicMaterial({ color: "#ff9d2e", transparent: true, opacity: 0.75 });
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.026, 0.07, 16), way);
    tip.position.copy(pts[40]); tip.quaternion.setFromUnitVectors(v(0, 1, 0), pts[40].clone().sub(pts[37]).normalize());
    const curve = new THREE.CatmullRomCurve3(pts);
    if (curve.getLength() > 0.15) scene.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 60, 0.007, 8), way), tip); // a drop shot hardly moves
    focus.copy(A.man.at("pelvis", v(0, 0.9, 0)));
    path.material.color.set("#4cc3ff"); path.material.opacity = 1; mark.material.color.set("#4cc3ff");
    const fill = new THREE.DirectionalLight("#ffffff", 1.2); fill.position.set(1.5, 2.5, -3); scene.add(fill);
    ctl.enableZoom = false;
    canvas.style.touchAction = "pan-y"; // on a page: up and down scrolls, sideways turns
  }

  let view: View = "auto", dirty = true;
  const target = v(0, 0.93, 0), deep = shots.some((s) => Math.abs(s.c.z) > 1.85); // defence far from the table
  const place = (t: number) => {
    const wide = clamp(cam.aspect, 0.5, 1.8), k = Math.max(1, 1.25 / wide);
    if (solo) {
      if (view !== "auto" && !dirty) return;
      const side = shots[0].stroke.back || shots[0].own ? -1 : 1; // the side where the bat and the free hand are best seen
      const a = { auto: 1.15 * side + Math.sin((t / LOOP) * Math.PI * 2) * 0.5, side: Math.PI / 2, front: 2.55 * side, behind: 0.45, top: 0.001 }[view], d = 2.85 * Math.max(1, 1.05 / cam.aspect);
      ctl.target.set(focus.x, 0.82, focus.z - 0.24);
      cam.position.set(Math.sin(a) * d, view === "top" ? d : 0.55, Math.cos(a) * d).add(ctl.target);
    } else if (view === "auto") {
      const tall = clamp((1.35 - cam.aspect) / 0.45); // on an upright phone: more from behind, so both players fit
      const a = mix(0.72, 0.1, tall) + Math.sin((t / LOOP) * Math.PI * 2) * mix(0.5, -0.2, tall), d = mix(5.7, 8.0, tall) * (deep ? 1.15 : 1);
      cam.position.set(Math.sin(a) * d, 1.5 + 0.15 * d, Math.cos(a) * d); ctl.target.copy(target); ctl.target.x -= 0.2 * tall;
    } else if (dirty) {
      const p = { behind: v(0.75, 2.35, 5.2), front: v(0.75, 2.35, -5.2), side: v(6.3, 1.7, 0.001), top: v(0, 8.6, 0.35) }[view];
      ctl.target.copy(target); cam.position.copy(p.sub(target).multiplyScalar(view === "side" ? k : Math.min(k, 1.25)).add(target));
    }
    dirty = false;
  };
  canvas.addEventListener("pointerdown", () => { if (view === "auto") { view = "behind"; dirty = false; api.onFree?.(); } });

  const firstAt = (t: number) => shots.find((s) => s.rally === partAt(t))!;
  const shotAt = (t: number) => { let s = firstAt(t); for (const x of shots) if (x.rally === s.rally && x.t <= t) s = x; return s; };
  // a rally that does not start with a serve: the ball is played in from the other side
  const feeds = parts.map((_, i) => { const s = shots.find((x) => x.rally === i)!; return s.feed && ({ ...s, c: vec(s.feed.c), land: vec(s.feed.land), next: s.c, d: s.feed.d, own: undefined, net: s.feed.net ?? 0.12, up: s.feed.up ?? 0.06 }); });
  const ballPos = (t: number, out: V) => {
    const s0 = firstAt(t), feed = feeds[s0.rally];
    if (t < s0.t) {
      if (feed) return flight(feed, clamp((t - s0.t + feed.d) / feed.d), out);
      const up = s0.t - TOSS, from = toss[s0.rally]; // leaves the hand
      if (t <= up) return out.copy(from);
      const f = (t - up) / (s0.t - up);
      out.lerpVectors(from, s0.c, f); out.y += 1.75 * f * (1 - f);
      return out;
    }
    const s = shotAt(t);
    return flight(s, clamp((t - s.t) / s.d), out);
  };
  const toss = parts.map(() => v());
  const eyes = (t: number) => { // follow the ball smoothly, also when it is struck
    const { from, to } = parts[partAt(t)], eye = v();
    for (let i = -4; i <= 4; i++) eye.add(ballPos(clamp(t + i * 0.035, from, to - 0.001), p2).multiplyScalar(1 / 9));
    return eye;
  };
  const p = v(), p2 = v();
  const api = {
    onFree: undefined as undefined | (() => void),
    onChange: undefined as undefined | (() => void),
    dispose() {
      ctl.dispose();
      scene.traverse((o) => { if (o instanceof THREE.Mesh && !(o instanceof THREE.SkinnedMesh)) o.geometry.dispose(); if (o instanceof THREE.Mesh || o instanceof THREE.Sprite) for (const m of [o.material].flat()) m.dispose(); });
      renderer.dispose(); renderer.forceContextLoss();
    },
    setView(x: View) { view = x; dirty = true; },
    resize(w: number, h: number, dpr: number) { renderer.setPixelRatio(dpr); renderer.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); dirty = true; },
    step(t: number) { return shotAt(t + 0.02).n; },
    render(t: number) {
      const s = shotAt(t), s0 = firstAt(t), eye = eyes(t);
      ballPos(t, p); A.update(t, eye); if (!solo) B.update(t, eye);
      if (!s0.feed && t < s0.t - TOSS) p.copy((s0.p === "A" ? A : B).palm);
      ball.position.copy(p);
      const flying = t >= s0.t;
      trail.forEach((m, i) => { const tt = t - (i + 1) * 0.0055; m.visible = flying && tt >= s0.t; if (m.visible) m.position.copy(ballPos(tt, p2)); });
      path.visible = mark.visible = spinHolder.visible = flying;
      if (flying) {
        const a = pathG.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i <= 60; i++) { flight(s, i / 60, p2); a.setXYZ(i, p2.x, p2.y, p2.z); }
        a.needsUpdate = true; path.computeLineDistances();
        const u = (t - s.t) / s.d, dl = p.distanceTo(s.land);
        mark.position.set(s.land.x, TOP + 0.004, s.land.z); mark.scale.setScalar(1 + clamp(1 - dl / 0.5) * 0.9); (mark.material as THREE.MeshBasicMaterial).opacity = 0.35 + 0.6 * clamp(1 - dl / 0.5);
        spinHolder.position.copy(p); const dir = p2.copy(s.land).sub(s.c).setY(0).normalize();
        // topspin: the top of the ball turns forward
        spinHolder.matrixWorldNeedsUpdate = true;
        spinHolder.quaternion.setFromRotationMatrix(basis(dir, v(0, 1, 0), dir.clone().cross(v(0, 1, 0)), v()));
        spin.rotation.z = -(t - s.t) * 9 * s.spin; spin.scale.y = s.spin < 0 ? -1 : 1; sm.opacity = (s.spin ? 0.9 : 0) * clamp(u * 10) * clamp((1 - u) * 10);
      }
      place(t); ctl.update();
      renderer.render(scene, cam);
    },
  };
  // where the ball leaves the hand
  for (const [i] of parts.entries()) {
    const s = shots.find((x) => x.rally === i)!, b = s.p === "A" ? A : B;
    if (!s.feed) { b.update(s.t - TOSS, v(0, 1, s.p === "A" ? 0.8 : -0.8)); toss[i].copy(b.palm); }
  }
  ctl.addEventListener("change", () => api.onChange?.());
  return api;
}
