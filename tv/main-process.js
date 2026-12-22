"use strict";
// The desktop main process, running inside the WebView.
//
// Every src/ipc module that is portable is registered against the fake
// ipcMain from ./node/electron.js, so the resolver, catalogue and subtitle
// logic is the desktop code, unchanged. What needs Android (HTTP with custom
// headers, the loopback player server, files, secure storage) goes through
// the native bridge.

const electron = require("./node/electron.js");
const { ipcMain } = electron;
const playerHost = require("./player-host.js");
const { callNativeSafe } = require("../src/platform/tv/bridge.js");

// The Arabic tier logs its decisions only when ARABIC_DEBUG is on; the build
// points that at this global, which Settings turns on through localStorage.
// It has to be set before the tier is required.
try {
  globalThis.__STREAMBERT_ARABIC_DEBUG__ =
    localStorage.getItem("streambert.arabicDebug") === "1" ? "1" : "";
} catch {
  globalThis.__STREAMBERT_ARABIC_DEBUG__ = "";
}

// Those lines are the only way to see where a provider stops, so on the TV
// they are mirrored into the app's own diagnostics log.
const consoleError = console.error.bind(console);
console.error = (...args) => {
  consoleError(...args);
  const text = args.map((value) => (typeof value === "string" ? value : String(value))).join(" ");
  if (!text.startsWith("[arabic]")) return;
  callNativeSafe("log.write", { entries: [{ level: "debug", message: text }] });
};

// The desktop modules read the node globals directly.
const { Buffer } = require("./node/buffer.js");
if (typeof globalThis.Buffer === "undefined") globalThis.Buffer = Buffer;

// The Arabic tier builds its player page through this module; point it at the
// native loopback server before the resolver layer is loaded.
const arabicPlayer = require("../src/ipc/arabicPlayer.js");
arabicPlayer.setPlayerVideo = (args) => playerHost.setPlayerVideo(args, "arabic");
arabicPlayer.closePlayer = (token) => playerHost.closePlayer(token);
arabicPlayer.setExpiredHandler = (fn) => playerHost.setExpiredHandler(fn);

const hianime = require("../src/ipc/hianime.js");
const arabicSources = require("../src/ipc/arabicSources.js");
const embedwave = require("../src/ipc/embedwave.js");
const sourceHealth = require("../src/ipc/sourceHealth.js");
const mdblist = require("../src/ipc/mdblist.js");
const imdb = require("../src/ipc/imdb.js");
const subtitles = require("../src/ipc/subtitles.js");
const iptv = require("../src/ipc/iptv.js");
const iptvCustom = require("../src/ipc/iptvCustom.js");

const mainWindow = electron.mainWindow;

hianime.register();
arabicSources.register();
embedwave.register();
sourceHealth.register();
mdblist.register();
imdb.register();
subtitles.register({
  getDownloads: () => [],
  saveDownloads: () => {},
});
iptv.register(ipcMain, () => mainWindow);
iptvCustom.register(ipcMain, () => mainWindow, {
  dir: () => "/virtual/userData",
  dialog: electron.dialog,
});

playerHost.install();

// Channels whose implementation is host-specific. They win over whatever the
// module registered, because the module's version needs a node server.
const overrides = new Map([
  ["set-player-video", (args) => playerHost.setPlayerVideo(args, "hianime")],
  ["set-arabic-player-video", (args) => playerHost.setPlayerVideo(args, "arabic")],
  ["close-arabic-player", (token) => playerHost.closePlayer(token)],
]);

function hasChannel(channel) {
  return overrides.has(channel) || electron._internals.handlers.has(channel);
}

async function invoke(channel, args) {
  const override = overrides.get(channel);
  if (override) return override(args);
  const handler = electron._internals.handlers.get(channel);
  if (!handler) {
    const error = new Error(`no handler for ${channel}`);
    error.code = "NO_HANDLER";
    throw error;
  }
  return handler(electron._internals.makeEvent(), args);
}

function send(channel, args) {
  for (const fn of electron._internals.listeners.get(channel) || []) {
    fn(electron._internals.makeEvent(), args);
  }
}

module.exports = { invoke, send, hasChannel };
