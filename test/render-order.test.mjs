// ── Hook dependency order ────────────────────────────────────────────────────
// A dependency array is evaluated during render, so an identifier declared
// with `const` *after* the hook call throws "Cannot access 'x' before
// initialization" (a TDZ ReferenceError) on the first render. That shipped
// once (EmbedWave's audio language was read by a `useCallback` 270 lines above
// its declaration) and the minified bundle only said "Cannot access 'or'".
//
// This walks every page and component, finds the last argument of each
// `useEffect` / `useMemo` / `useCallback` / `useLayoutEffect` call, and fails
// when a bare identifier in it is declared later at the same brace depth.

import assert from "node:assert/strict";
import test from "node:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DIRS = [path.join(root, "src/pages"), path.join(root, "src/components")];
const HOOK = /use(Effect|Memo|Callback|LayoutEffect)\s*\(/;

/** Replace strings and comments with spaces, keeping every offset and newline. */
function blank(text) {
  let out = text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
  out = out.replace(/\/\/[^\n]*/g, (m) => " ".repeat(m.length));
  out = out.replace(/'(?:[^'\\\n]|\\.)*'/g, (m) => "'" + " ".repeat(Math.max(0, m.length - 2)) + "'");
  out = out.replace(/"(?:[^"\\\n]|\\.)*"/g, (m) => '"' + " ".repeat(Math.max(0, m.length - 2)) + '"');
  out = out.replace(/`(?:[^`\\]|\\.)*`/g, (m) => "`" + " ".repeat(Math.max(0, m.length - 2)) + "`");
  return out;
}

const lineOf = (text, index) => {
  let line = 1;
  for (let i = 0; i < index; i++) if (text[i] === "\n") line += 1;
  return line;
};

function braceDepth(text, index) {
  let depth = 0;
  for (let i = 0; i < index; i++) {
    if (text[i] === "{") depth += 1;
    else if (text[i] === "}") depth -= 1;
  }
  return depth;
}

function matchForward(text, start, open, close) {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    if (text[i] === open) depth += 1;
    else if (text[i] === close) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Split on commas that are not inside () [] {} */
function splitTopLevel(text) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if ("([{".includes(ch)) depth += 1;
    else if (")]}".includes(ch)) depth -= 1;
    else if (ch === "," && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

function declarations(text) {
  const found = new Map();
  const add = (name, index) => {
    if (!found.has(name)) {
      found.set(name, { line: lineOf(text, index), depth: braceDepth(text, index) });
    }
  };
  for (const m of text.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/g)) {
    add(m[1], m.index);
  }
  for (const m of text.matchAll(/\b(?:const|let|var)\s+\[\s*([A-Za-z_$][\w$]*)\s*,/g)) {
    add(m[1], m.index);
  }
  for (const m of text.matchAll(/\b(?:const|let|var)\s*\{([^}]*)\}\s*=/g)) {
    for (const raw of m[1].split(",")) {
      const name = raw.trim().split(":").pop().trim();
      if (/^[A-Za-z_$][\w$]*$/.test(name)) add(name, m.index);
    }
  }
  return found;
}

function orderProblems(raw, label) {
  const text = blank(raw);
  const decls = declarations(text);
  const problems = [];

  for (const match of text.matchAll(new RegExp(HOOK, "g"))) {
    const open = match.index + match[0].length - 1;
    const close = matchForward(text, open, "(", ")");
    if (close < 0) continue;
    const args = splitTopLevel(text.slice(open + 1, close)).filter((arg) => arg.trim());
    const lastArg = (args[args.length - 1] || "").trim();
    if (!lastArg.startsWith("[")) continue;
    const inner = lastArg.slice(1, lastArg.lastIndexOf("]"));
    const deps = splitTopLevel(inner)
      .map((part) => part.trim())
      .filter((part) => /^[A-Za-z_$][\w$]*$/.test(part));

    const hookLine = lineOf(text, match.index);
    const hookDepth = braceDepth(text, match.index);
    for (const name of deps) {
      const at = decls.get(name);
      if (at && at.line > hookLine && at.depth === hookDepth) {
        problems.push(
          `${label}: line ${hookLine} reads '${name}' before its declaration on line ${at.line}`,
        );
      }
    }
  }
  return problems;
}

test("no hook dependency array reads a variable declared below it", () => {
  const problems = [];
  for (const dir of DIRS) {
    for (const file of readdirSync(dir).filter((name) => name.endsWith(".jsx"))) {
      const full = path.join(dir, file);
      problems.push(...orderProblems(readFileSync(full, "utf8"), file));
    }
  }
  assert.deepEqual(problems, []);
});
