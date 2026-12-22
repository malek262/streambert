// The TV guest must not look like a sandboxed frame.
//
// Electron's <webview sandbox> attribute is the OS-level process sandbox, so
// the desktop guest could open windows and show dialogs. An iframe sandbox
// takes those away and the providers answer "please disable sandbox". The
// same class of mistake is the no-referrer policy, which one provider
// refuses outright. Both are one-line regressions, so they are pinned here.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(
  new URL("../src/components/GuestFrame.jsx", import.meta.url),
  "utf8",
);

test("the TV guest carries no iframe sandbox attribute", () => {
  assert.ok(
    !/\bsandbox=\{/.test(source),
    "the iframe must not apply the sandbox attribute",
  );
});

test("the TV guest does not force a referrer policy", () => {
  assert.ok(
    !/referrerPolicy=/.test(source),
    "a provider refuses the no-referrer policy on its embed",
  );
});
