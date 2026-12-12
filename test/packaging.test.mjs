import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";

// Guards the packaging contract: everything the main process loads at runtime
// must live inside the roots electron-builder ships (see build.files in
// package.json). An asar cannot resolve ESM imports from src/utils, which is
// exactly how the Arabic resolvers broke in the installed build.

const ROOT = path.resolve(import.meta.dirname, "..");
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
const PACKAGED_ROOTS = pkg.build.files.filter(
  (entry) => !entry.startsWith("!") && !entry.startsWith("**"),
);

const mainProcessFiles = () => {
  const ipcDir = path.join(ROOT, "src/ipc");
  return [
    path.join(ROOT, "index.js"),
    path.join(ROOT, "preload.js"),
    ...fs
      .readdirSync(ipcDir)
      .filter((name) => name.endsWith(".js"))
      .map((name) => path.join(ipcDir, name)),
  ];
};

// Patterns are anchored on real module specifiers so doc comments that merely
// mention ".mjs" test files do not trip the guard.
const DYNAMIC_IMPORT = /\bimport\s*\(\s*["'`]/;
const STATIC_IMPORT = /^\s*import\s[^;]*\bfrom\s*["']/m;
const ESM_SPECIFIER =
  /(?:require|import)\s*\(\s*["'][^"']*\.mjs["']\s*\)|from\s*["'][^"']*\.mjs["']/;

const relativeRequires = (source) =>
  [...source.matchAll(/require\(\s*["'](\.[^"']+)["']\s*\)/g)].map((m) => m[1]);

test("main-process code never loads ESM at runtime", () => {
  for (const file of mainProcessFiles()) {
    const source = fs.readFileSync(file, "utf8");
    const name = path.relative(ROOT, file);
    assert.ok(
      !DYNAMIC_IMPORT.test(source),
      `${name} uses dynamic import("…"), which cannot resolve inside an asar`,
    );
    assert.ok(
      !STATIC_IMPORT.test(source),
      `${name} uses a static ESM import`,
    );
    assert.ok(
      !ESM_SPECIFIER.test(source),
      `${name} loads a .mjs module`,
    );
  }
});

test("every relative require of the main process stays inside the packaged roots", () => {
  for (const file of mainProcessFiles()) {
    const dir = path.dirname(file);
    for (const specifier of relativeRequires(fs.readFileSync(file, "utf8"))) {
      const resolvedBase = path.resolve(dir, specifier);
      const resolved = fs.existsSync(resolvedBase)
        ? resolvedBase
        : `${resolvedBase}.js`;
      assert.ok(
        fs.existsSync(resolved),
        `${path.relative(ROOT, file)} requires missing ${specifier}`,
      );
      // `build.files` always uses POSIX separators, while path.relative()
      // returns backslashes on Windows: normalise before comparing.
      const relative = path.relative(ROOT, resolved).split(path.sep).join("/");
      assert.ok(
        PACKAGED_ROOTS.some(
          (root) =>
            relative === root ||
            (root.endsWith("/**/*") && relative.startsWith(root.slice(0, -4))),
        ),
        `${path.relative(ROOT, file)} requires ${relative}, which build.files does not ship`,
      );
    }
  }
});

test("preload scripts referenced by path are packaged", () => {
  const index = fs.readFileSync(path.join(ROOT, "index.js"), "utf8");
  const referenced = [
    ...index.matchAll(/path\.join\(\s*__dirname\s*,\s*"([^"]+)"\s*\)/g),
  ].map((m) => m[1]);
  for (const name of referenced) {
    if (!name.endsWith(".js")) continue;
    assert.ok(
      PACKAGED_ROOTS.includes(name),
      `index.js loads ${name} but build.files does not ship it`,
    );
  }
});
