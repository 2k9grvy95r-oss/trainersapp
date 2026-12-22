import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { CLIENT_MESSAGES, pickMessages } from "./client-messages.ts";

const SRC = resolve(import.meta.dirname, "..");

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((f) =>
    f.isDirectory() ? filesUnder(join(dir, f.name)) : /\.tsx?$/.test(f.name) && !f.name.endsWith(".test.ts") ? [join(dir, f.name)] : []);
}

function importsOf(file: string, code: string): string[] {
  return [...code.matchAll(/(?:from|import\()\s*"([@.][^"]*)"/g)].flatMap(([, path]) => {
    const base = path.startsWith("@/") ? join(SRC, path.slice(2)) : resolve(dirname(file), path);
    return ["", ".ts", ".tsx", "/index.ts", "/index.tsx"].map((e) => base + e).filter((f) => /\.tsx?$/.test(f) && existsSync(f)).slice(0, 1);
  });
}

// Every file that ends up in the browser: the "use client" files and what they import.
function browserFiles() {
  const todo = filesUnder(SRC).filter((f) => /^\s*"use client"/.test(readFileSync(f, "utf8")));
  const seen = new Set<string>();
  while (todo.length) {
    const file = todo.pop()!;
    const code = readFileSync(file, "utf8");
    if (seen.has(file) || /^\s*"use server"/.test(code)) continue;
    seen.add(file);
    todo.push(...importsOf(file, code));
  }
  return [...seen];
}

test("every text a browser component uses travels with the page", () => {
  const missing: string[] = [];
  for (const file of browserFiles()) {
    const code = readFileSync(file, "utf8");
    const calls = [...code.matchAll(/(?:const (\w+) = )?useTranslations\(([^)]*)\)/g)];
    for (const [, name, arg] of calls) {
      const ns = arg.match(/^"([\w.]+)"$/)?.[1];
      assert.ok(ns, `${file}: useTranslations needs a fixed name, so this test can check it`);
      if (CLIENT_MESSAGES.includes(ns)) continue;
      // Only some keys of this part are sent: each key used must be one of them.
      const keys = name ? [...code.matchAll(new RegExp(`\\b${name}\\(([^,)]*)`, "g"))].flatMap(([, k]) => k.match(/"[\w.]+"/g) ?? ["?"]) : ["?"];
      for (const k of keys) if (!CLIENT_MESSAGES.includes(`${ns}.${k.replaceAll('"', "")}`)) missing.push(`${file}: ${ns}.${k}`);
    }
  }
  assert.deepEqual(missing, []);
});

test("only the listed texts are picked", () => {
  const all = { a: { x: "1", y: "2" }, b: { x: "3", y: { z: "4" } }, c: { x: "5" } };
  assert.deepEqual(pickMessages(all, ["a", "!a.y", "b.y", "b.none"]), { a: { x: "1" }, b: { y: { z: "4" } } });
});

test("every listed text exists in the standard texts", () => {
  const nl = JSON.parse(readFileSync(join(SRC, "../messages/nl.json"), "utf8")) as Record<string, Record<string, unknown>>;
  for (const path of CLIENT_MESSAGES) {
    const [ns, key] = path.replace("!", "").split(".");
    assert.ok(key ? key in (nl[ns] ?? {}) : ns in nl, path);
  }
});
