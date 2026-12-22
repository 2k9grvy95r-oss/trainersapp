// Makes the still pictures of the strokes (public/3d/strokes-1) with the 3D players of the app itself.
// Run after a change of the strokes or the players: node scripts/technique-pictures.mjs
// Phones keep files under /3d: when pictures change after going live, use a new folder name (also in src/lib/technique.ts).
import { execFileSync } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, normalize } from "node:path";
import { chromium } from "@playwright/test";

const root = join(import.meta.dirname, ".."), out = join(root, "public/3d/strokes-1"), work = mkdtempSync(join(tmpdir(), "strokes-"));
const lib = join(root, "src/lib");
writeFileSync(join(work, "main.ts"), `
import { createScene, loadHuman } from "${lib}/exercise-3d/scene";
import { buildStroke } from "${lib}/exercise-3d/timeline";
import { momentsOf } from "${lib}/exercise-3d/strokes";
import { STROKES, shownOf } from "${lib}/technique";
Object.assign(window, {
  all: STROKES.flatMap(shownOf),
  async pictures({ kind, stepIn }) {
    await loadHuman();
    const moments = momentsOf(kind), line = buildStroke(kind, !!stepIn, moments), canvas = document.createElement("canvas");
    const s = createScene(canvas, line), made = {};
    s.resize(480, 400, 1);
    s.setView(kind.startsWith("fh") ? "side" : "front");
    for (const [phase, t] of Object.entries(moments)) { s.render(line.shots[0].t + t); made[phase] = canvas.toDataURL("image/webp", 0.85); }
    s.dispose();
    return made;
  },
});`);
execFileSync("npx", ["--yes", "esbuild@0.25", join(work, "main.ts"), "--bundle", "--format=iife", `--outfile=${join(work, "out.js")}`, "--log-level=warning"], { cwd: root, stdio: "inherit", env: { ...process.env, NODE_PATH: join(root, "node_modules") } });
const server = createServer((req, res) => {
  const path = normalize(new URL(req.url, "http://x").pathname);
  const file = path === "/out.js" ? join(work, "out.js") : path.startsWith("/3d/") ? join(root, "public", path) : "";
  if (file && existsSync(file)) createReadStream(file).pipe(res);
  else res.setHeader("content-type", "text/html").end('<script src="/out.js"></script>');
}).listen(0);
const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"], executablePath: process.env.CHROMIUM });
const page = await browser.newPage();
await page.goto(`http://localhost:${server.address().port}/`);
mkdirSync(out, { recursive: true });
for (const stroke of await page.evaluate(() => window.all)) {
  const made = await page.evaluate((s) => window.pictures(s), stroke);
  for (const [phase, url] of Object.entries(made)) writeFileSync(join(out, `${stroke.kind}-${phase}.webp`), Buffer.from(url.split(",")[1], "base64"));
}
await browser.close();
server.close();
rmSync(work, { recursive: true });
