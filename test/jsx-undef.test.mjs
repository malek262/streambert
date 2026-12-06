import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

// A component used in JSX but never imported or declared compiles fine and
// fails at runtime ("X is not defined"), which is exactly what this guards.

const SRC = path.join(process.cwd(), "src");

function jsxFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) jsxFiles(full, out);
    else if (entry.name.endsWith(".jsx")) out.push(full);
  }
  return out;
}

function declaredNames(source) {
  const names = new Set();
  for (const match of source.matchAll(
    /import\s+([A-Z][A-Za-z0-9_$]*)\s*(?:,|from)/g,
  )) {
    names.add(match[1]);
  }
  for (const match of source.matchAll(
    /import\s+[A-Za-z0-9_$]*\s*,?\s*\{([^}]+)\}\s*from/g,
  )) {
    for (const part of match[1].split(",")) {
      const name = part.trim().split(/\s+as\s+/).pop();
      if (name) names.add(name);
    }
  }
  for (const match of source.matchAll(/import\s+\*\s+as\s+([A-Za-z0-9_$]+)/g)) {
    names.add(match[1]);
  }
  for (const match of source.matchAll(
    /(?:function|const|let|var|class)\s+([A-Z][A-Za-z0-9_$]*)/g,
  )) {
    names.add(match[1]);
  }
  return names;
}

function usedComponents(source) {
  const used = new Set();
  for (const match of source.matchAll(/<([A-Z][A-Za-z0-9_$]*)/g)) {
    used.add(match[1]);
  }
  return used;
}

test("every component used in JSX is imported or declared", () => {
  const problems = [];
  for (const file of jsxFiles(SRC)) {
    const source = fs.readFileSync(file, "utf8");
    const declared = declaredNames(source);
    for (const name of usedComponents(source)) {
      if (!declared.has(name)) {
        problems.push(`${path.relative(process.cwd(), file)}: <${name}>`);
      }
    }
  }
  assert.deepEqual(problems, [], `undefined components:\n${problems.join("\n")}`);
});
