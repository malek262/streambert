// The in-renderer main process has to expose the same API the shell calls.
//
// This is the regression test for the bug that broke every Arabic server on
// Android TV: esbuild wraps a CommonJS entry in a default export, so the
// shell's `main.invoke` was undefined and every handler threw
// "invoke is not a function".

import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const shim = (name) => path.join(root, "tv", "node", `${name}.js`);

test("the TV main process exposes invoke and registers the source handlers", async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "streambert-tv-"));
  const bundle = path.join(dir, "main-process.bundle.mjs");
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  await build({
    entryPoints: [path.join(root, "tv", "main-process.js")],
    outfile: bundle,
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "es2020",
    logLevel: "silent",
    alias: {
      fs: shim("fs"),
      "node:fs": shim("fs"),
      path: shim("path"),
      "node:path": shim("path"),
      os: shim("os"),
      "node:os": shim("os"),
      crypto: shim("crypto"),
      "node:crypto": shim("crypto"),
      http: shim("http"),
      "node:http": shim("http"),
      https: shim("https"),
      "node:https": shim("https"),
      net: shim("net"),
      "node:net": shim("net"),
      dns: shim("dns"),
      "node:dns": shim("dns"),
      zlib: shim("zlib"),
      "node:zlib": shim("zlib"),
      child_process: shim("child_process"),
      "node:child_process": shim("child_process"),
      buffer: shim("buffer"),
      "node:buffer": shim("buffer"),
      electron: shim("electron"),
    },
  });

  // The shell runs in a WebView; the bundle only needs these globals.
  const answers = {
    "player.server.start": { port: 4321 },
    "player.session.register": {},
  };
  globalThis.window = {
    __STREAMBERT_TV__: { queue: [], receive: null },
    streambertNative: {
      postMessage(payload) {
        const message = JSON.parse(payload);
        const result = answers[message.method] || {};
        queueMicrotask(() => {
          globalThis.window.__STREAMBERT_TV__.receive({
            v: 1,
            id: message.id,
            ok: true,
            result,
          });
        });
      },
    },
  };
  globalThis.document = {
    addEventListener() {},
    querySelectorAll: () => [],
    createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }),
  };
  t.after(() => {
    delete globalThis.window;
    delete globalThis.document;
  });

  const namespace = await import(pathToFileURL(bundle).href);
  const main = namespace.default ?? namespace;

  // The bundle and this file share one bridge instance through the global,
  // so installing it here is what the shell entry does at boot.
  const { installBridge } = await import("../src/platform/tv/bridge.js");
  installBridge();

  assert.equal(typeof main.invoke, "function", "the shell calls main.invoke");
  assert.equal(typeof main.hasChannel, "function");

  for (const channel of [
    "resolve-arabic-source",
    "list-arabic-episodes",
    "set-arabic-player-video",
    "resolve-hianime",
    "resolve-embedwave-source",
    "search-subtitles",
    "mdblist-call",
    "imdb-call",
    "iptv-sources",
  ]) {
    assert.ok(main.hasChannel(channel), `${channel} must be registered`);
  }

  // The Arabic tier's player page comes from the native loopback server.
  const player = await main.invoke("set-arabic-player-video", {
    url: "https://example.com/stream.m3u8",
    referer: "https://example.com/",
    startTime: 12,
  });
  assert.match(player.playerUrl, /^http:\/\/127\.0\.0\.1:4321\/player\?t=[a-f0-9]+$/);

  // Unknown channels fail loudly instead of hanging.
  await assert.rejects(() => main.invoke("does-not-exist", {}), /no handler/);
});
