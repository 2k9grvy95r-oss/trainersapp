// Makes js/vendor/film.js and film3d.js of Club out of the animation of the app. Club itself has no build step, so the result is committed.
//   npm install --no-save esbuild three@0.188.0 && node nextcloud/film/build.mjs
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, "../.."), { build } = createRequire(join(process.env.FILM_MODULES ?? root, "x.js"))("esbuild");
// In Club the body is part of the script (a web server for Nextcloud gives no .json), and the skins are in img/3d.
const human = {
  name: "human",
  setup(b) {
    b.onLoad({ filter: /exercise-3d[\\/]human\.ts$/ }, async ({ path }) => {
      let text = await readFile(path, "utf8");
      for (const [a, z] of [[/const DIR = .*\n/, 'const DIR = (document.currentScript as HTMLScriptElement).src.replace(/js\\/vendor\\/film3d\\.js.*/, "img/3d/");\nimport HUMAN from "../../../public/3d/human.json";\n'], [/const res = await fetch[\s\S]*?D = await res\.json\(\);/, "D = HUMAN as unknown as Data;"]]) {
        if (!a.test(text)) throw new Error(`human.ts changed: ${a}`);
        text = text.replace(a, z);
      }
      return { contents: text, loader: "ts" };
    });
  },
};
for (const name of ["film", "film3d"]) {
  await build({
    entryPoints: [join(here, `${name}.ts`)], outfile: join(root, `nextcloud/ttcclub/js/vendor/${name}.js`), bundle: true, minify: true, format: "iife", target: "es2020", plugins: [human], nodePaths: [join(process.env.FILM_MODULES ?? root, "node_modules")],
    legalComments: "inline", charset: "utf8", banner: { js: `/* Made by nextcloud/film/build.mjs: change it there. ${name === "film3d" ? "three.js: MIT, https://threejs.org. The players: MakeHuman, CC0, see img/3d/LICENSE.txt. " : ""}*/` },
  });
}
