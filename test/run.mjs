// Cross-platform test entry point.
//
// `node --test test/*.test.mjs` relies on the shell expanding the glob, which
// never happens on Windows (npm passes the pattern through literally and the
// runner reports "Could not find …\test\*.test.mjs"). The files are resolved
// here instead, so `npm test` behaves the same on every platform.

import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.dirname(fileURLToPath(import.meta.url));
const files = readdirSync(dir)
  .filter((name) => name.endsWith(".test.mjs"))
  .sort()
  .map((name) => path.join(dir, name));

if (!files.length) {
  console.error("No test files found in", dir);
  process.exit(1);
}

const result = spawnSync(process.execPath, ["--test", ...files], {
  stdio: "inherit",
});

process.exit(result.status ?? 1);
