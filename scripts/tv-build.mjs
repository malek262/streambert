// Two-stage TV web build.
//
// 1. esbuild bundles the desktop main process (src/ipc modules + the node and
//    electron shims) into one ESM file that runs inside the WebView.
// 2. Vite builds the React shell with the TV entry.
// 3. The main-process bundle is copied next to the shell so the entry can
//    import it at runtime.

import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const mainOut = join(root, "build", "tv-main");
const webOut = join(root, "build", "tv-web");

const shim = (name) => join(root, "tv", "node", `${name}.js`);

await build({
  entryPoints: [join(root, "tv", "main-process.js")],
  outfile: join(mainOut, "main-process.bundle.js"),
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2020",
  minify: true,
  legalComments: "none",
  logLevel: "warning",
  // The desktop modules read process.platform / process.env on a few paths.
  banner: {
    js:
      "var process = { platform: 'android', env: {}, pid: 1, execPath: '', argv: [], " +
      "versions: {}, cwd: function () { return '/'; } };",
  },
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
  // The Arabic tier's own logging is behind ARABIC_DEBUG; on the TV the flag
  // comes from localStorage so it can be turned on from Settings.
  define: {
    "process.env.ARABIC_DEBUG":
      "String((typeof localStorage !== 'undefined' && localStorage.getItem('streambert.arabicDebug')) || '')",
  },
});

execFileSync(process.execPath, [join(root, "node_modules", "vite", "bin", "vite.js"), "build", "--config", "vite.tv.config.mjs"], {
  cwd: root,
  stdio: "inherit",
});

mkdirSync(webOut, { recursive: true });
copyFileSync(join(mainOut, "main-process.bundle.js"), join(webOut, "main-process.bundle.js"));

// The renderer asks for ./logo.svg next to the page (src/components/Icons.jsx).
for (const asset of ["logo.svg", "icon.png"]) {
  const source = join(root, "public", asset);
  if (existsSync(source)) copyFileSync(source, join(webOut, asset));
}

// The asset sync in Gradle fails the build on a missing entry, chunk or font,
// so the same check runs here where the message is readable.
const index = join(webOut, "index.html");
if (!existsSync(index)) throw new Error("tv web build produced no index.html");

const files = [];
const walk = (dir) => {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full);
    else files.push(full.slice(webOut.length + 1));
  }
};
walk(webOut);

console.log(`tv web bundle: ${files.length} files in ${webOut}`);
