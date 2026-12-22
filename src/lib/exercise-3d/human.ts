// A human body (MakeHuman, CC0; see public/3d/LICENSE.txt) whose bones are placed by hand for every frame.
import * as THREE from "three";

type V = THREE.Vector3; type Q = THREE.Quaternion; type M = THREE.Matrix4;
const v = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = v(0, 1, 0);
type Data = { bones: string[]; rest: Record<string, number[]>; parts: Record<string, { p: string; nr: string; uv: string; j: string; w: string; i: string }> };
const DIR = "/3d/"; // phones keep these files (sw.js): give a changed file a new name
let D: Data;
let rest: Record<string, V>;
let HR: Record<"L" | "R", { f: V; a: V; n: V }>;
export let LEN: { uarm: number; farm: number; thigh: number; calf: number; ankle: number };
const geos: Record<string, THREE.BufferGeometry> = {};
const bytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

let loading: Promise<void> | null = null;
/** Fetches the body once; everything else in this file needs it. */
export function loadHuman(): Promise<void> {
  loading ??= (async () => {
    const res = await fetch(`${DIR}human.json`);
    if (!res.ok) throw new Error(`human.json: ${res.status}`);
    D = await res.json();
    rest = Object.fromEntries(Object.entries(D.rest).map(([k, a]) => [k, v().fromArray(a)]));
    LEN = {
      uarm: rest.shR.distanceTo(rest.elR), farm: rest.elR.distanceTo(rest.wrR),
      thigh: rest.hipR.distanceTo(rest.knR), calf: rest.knR.distanceTo(rest.anR), ankle: rest.anR.y,
    };
    HR = { R: handRest("R"), L: handRest("L") };
    for (const [k, p] of Object.entries(D.parts)) {
      const g = new THREE.BufferGeometry(), f = new Float32Array(new Int16Array(bytes(p.p).buffer)).map((x) => x / 15000);
      g.setAttribute("position", new THREE.BufferAttribute(f, 3));
      g.setAttribute("normal", new THREE.BufferAttribute(new Int8Array(bytes(p.nr).buffer), 4, true));
      g.setAttribute("uv", new THREE.BufferAttribute(new Uint16Array(bytes(p.uv).buffer), 2, true));
      g.setAttribute("skinIndex", new THREE.BufferAttribute(bytes(p.j), 4));
      g.setAttribute("skinWeight", new THREE.BufferAttribute(bytes(p.w), 4, true));
      g.setIndex(new THREE.BufferAttribute(new Uint16Array(bytes(p.i).buffer), 1));
      geos[k] = g;
    }
    const names = { skin: "skin.jpg", shoes: "shoes.jpg", hair: "hair.webp", eyes: "eyes.webp" };
    T = Object.fromEntries(await Promise.all(Object.entries(names).map(async ([k, file]) => [k, await tex(DIR + file)] as const)));
  })().catch((e) => { loading = null; throw e; });
  return loading;
}
const tex = async (u: string) => { const t = await new THREE.TextureLoader().loadAsync(u); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; };
let T: Record<string, THREE.Texture>;
const frame = (d: V, pit: V) => { // rotation whose x runs along the bone and y to the side it bends to
  const x = d.clone().normalize(), y = pit.clone().addScaledVector(x, -pit.dot(x)).normalize();
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, x.clone().cross(y)));
};
const about = (q: Q, from: V, to: V): M => { const m = new THREE.Matrix4().makeRotationFromQuaternion(q); return m.setPosition(to.clone().sub(from.clone().applyQuaternion(q))); };
const FWD = v(0, 0, -1);
function handRest(s: string) {
  const f = rest[`f31${s}`].clone().sub(rest[`wr${s}`]).normalize(), across = rest[`f21${s}`].clone().sub(rest[`f51${s}`]); // little finger -> index
  const a = across.addScaledVector(f, -across.dot(f)).normalize(), n = s === "R" ? a.clone().cross(f) : f.clone().cross(a);
  return { f, a, n };
}
type HandT = { f: V; n: V }; // finger direction and palm normal

export class Human {
  group = new THREE.Group();
  bones: Record<string, THREE.Bone> = {};
  private w: Record<string, M> = {};
  constructor(shirt: string, shorts: string, hair = "#ffffff") {
    const list = D.bones.map((n) => { const b = new THREE.Bone(); b.matrixAutoUpdate = b.matrixWorldAutoUpdate = false; this.bones[n] = b; return b; });
    const sk = new THREE.Skeleton(list, list.map(() => new THREE.Matrix4()));
    const mats: Record<string, THREE.Material> = {
      body: new THREE.MeshStandardMaterial({ map: T.skin, roughness: 0.62 }), shirt: new THREE.MeshStandardMaterial({ color: shirt, roughness: 0.8, side: THREE.DoubleSide }),
      shorts: new THREE.MeshStandardMaterial({ color: shorts, roughness: 0.85, side: THREE.DoubleSide }), shoes: new THREE.MeshStandardMaterial({ map: T.shoes, roughness: 0.6 }),
      hair: new THREE.MeshStandardMaterial({ map: T.hair, color: new THREE.Color(hair).multiplyScalar(5), roughness: 0.7, side: THREE.DoubleSide, alphaTest: 0.35 }), eyes: new THREE.MeshStandardMaterial({ map: T.eyes, roughness: 0.25 }),
    };
    for (const k of Object.keys(geos)) {
      const m = new THREE.SkinnedMesh(geos[k], mats[k]);
      m.bindMode = THREE.DetachedBindMode; m.bind(sk, new THREE.Matrix4()); m.frustumCulled = false; m.castShadow = m.receiveShadow = true; this.group.add(m);
    }
  }
  private set(n: string, m: M) { this.w[n] = m; this.bones[n].matrixWorld.copy(m); }
  at(bone: string, p: V) { return p.clone().applyMatrix4(this.w[bone]); }
  /** Pelvis to head. pitch: how far each part leans forward (radians), yaw: hips and chest. */
  spine(hips: V, yawB: number, hipYaw: number, chestYaw: number, pitch: number[], headQ: Q) {
    const names = ["pelvis", "spine05", "spine04", "spine03", "spine02", "spine01", "neck01", "neck02", "head"];
    const mid = rest.hipR.clone().add(rest.hipL).multiplyScalar(0.5);
    let prev: M | null = null;
    names.forEach((n, i) => {
      const yaw = yawB + hipYaw + (chestYaw - hipYaw) * Math.min(1, i / 4);
      const q = new THREE.Quaternion().setFromAxisAngle(UP, yaw).multiply(new THREE.Quaternion().setFromAxisAngle(v(1, 0, 0), -pitch[Math.min(i, pitch.length - 1)]));
      if (n === "neck02") q.slerp(headQ, 0.5);
      if (n === "head") q.copy(headQ);
      const m: M = prev ? about(q, rest[n], rest[n].clone().applyMatrix4(prev)) : about(q, mid, hips);
      this.set(n, m); prev = m;
    });
  }
  clav(s: string, toward: V, k: number) {
    const c = rest[`clav${s}`], base = this.w.spine01, a = this.at("spine01", c), sh = this.at("spine01", rest[`sh${s}`]);
    const d = sh.clone().sub(a).normalize(), t = toward.clone().sub(a).normalize();
    const q = new THREE.Quaternion().slerp(new THREE.Quaternion().setFromUnitVectors(d, t), k);
    this.set(`clav${s}`, about(q, a, a).multiply(base));
    return this.at(`clav${s}`, rest[`sh${s}`]);
  }
  arm(s: string, sh: V, el: V, wr: V, hand: HandT, curl: number[][], thumb: number[]) {
    const [r1, r2, r3] = [rest[`sh${s}`], rest[`el${s}`], rest[`wr${s}`]];
    const du = el.clone().sub(sh), df = wr.clone().sub(el);
    const qu = frame(du, wr.clone().sub(el)).multiply(frame(r2.clone().sub(r1), FWD).invert());
    const qf = frame(df, sh.clone().sub(el)).multiply(frame(r3.clone().sub(r2), FWD).invert());
    // the shoulder follows the turning of the upper arm only half: less wringing of the sleeve
    const half = new THREE.Quaternion().setFromUnitVectors(r2.clone().sub(r1).normalize().applyMatrix4(new THREE.Matrix4().extractRotation(this.w[`clav${s}`])), du.clone().normalize()).multiply(new THREE.Quaternion().setFromRotationMatrix(this.w[`clav${s}`]));
    this.set(`uarm1${s}`, about(half.slerp(qu, 0.5), r1, sh)); this.set(`uarm2${s}`, about(qu, r1, sh));
    const R = HR[s as "R"], n = hand.n.clone(), f = hand.f.clone().normalize(); n.addScaledVector(f, -n.dot(f)).normalize();
    const qh = frame(f, n).multiply(frame(R.f, R.n).invert());
    // the forearm turns along with the hand (swing kept, twist shared)
    const fr = qf.clone().invert().multiply(qh), ax = r3.clone().sub(r2).normalize(), d = fr.x * ax.x + fr.y * ax.y + fr.z * ax.z;
    const tw = 2 * Math.atan2(d, fr.w), tn = Math.atan2(Math.sin(tw), Math.cos(tw));
    const twist = (k: number) => qf.clone().multiply(new THREE.Quaternion().setFromAxisAngle(ax, tn * k));
    this.set(`farm1${s}`, about(twist(0.25), r2, el)); this.set(`farm2${s}`, about(twist(0.7), r2, el));
    const mh = about(qh, r3, wr); this.set(`hand${s}`, mh);
    const bend = R.f.clone().cross(R.n).normalize();
    for (let i = 2; i <= 5; i++) { let m = mh; for (let j = 1; j <= 3; j++) { const h = rest[`f${i}${j}${s}`]; m = m.clone().multiply(about(new THREE.Quaternion().setFromAxisAngle(bend, curl[i - 2][j - 1]), h, h)); this.set(`f${i}${j}${s}`, m); } }
    // thumb: folds towards the palm side and across it
    const td = rest[`f13${s}`].clone().sub(rest[`f11${s}`]).normalize(), tb = td.clone().cross(R.n).normalize(), tc = td.clone().cross(R.a.clone().negate()).normalize();
    let m = mh;
    for (let j = 1; j <= 3; j++) { const h = rest[`f1${j}${s}`]; m = m.clone().multiply(about(new THREE.Quaternion().setFromAxisAngle(tb, thumb[0] * (j === 1 ? 1 : 0.3)).multiply(new THREE.Quaternion().setFromAxisAngle(tc, thumb[1] * (j === 1 ? 0.6 : 0.7))), h, h)); this.set(`f1${j}${s}`, m); }
  }
  leg(s: string, hip: V, kn: V, an: V, yaw: number, heel: number) {
    const [r1, r2, r3] = [rest[`hip${s}`], rest[`kn${s}`], rest[`an${s}`]], back = v(0, 0, 1);
    const qt = frame(kn.clone().sub(hip), an.clone().sub(kn)).multiply(frame(r2.clone().sub(r1), back).invert());
    const qc = frame(an.clone().sub(kn), hip.clone().sub(kn)).multiply(frame(r3.clone().sub(r2), back).invert());
    const pel = new THREE.Quaternion().setFromRotationMatrix(this.w.pelvis);
    this.set(`thigh1${s}`, about(qt.clone().slerp(pel, 0.12), r1, hip)); this.set(`thigh2${s}`, about(qt, r1, hip)); this.set(`calf${s}`, about(qc, r2, kn));
    const qy = new THREE.Quaternion().setFromAxisAngle(UP, yaw), qf = qy.clone().multiply(new THREE.Quaternion().setFromAxisAngle(v(1, 0, 0), -heel));
    this.set(`foot${s}`, about(qf, r3, an));
    this.set(`toe${s}`, about(qy.clone().multiply(new THREE.Quaternion().setFromAxisAngle(v(1, 0, 0), -heel * 0.15)), rest[`to${s}`], this.at(`foot${s}`, rest[`to${s}`])));
  }
  hip(s: string) { return this.at("pelvis", rest[`hip${s}`]); }
}
