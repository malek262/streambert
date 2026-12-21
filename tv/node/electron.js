"use strict";
// Electron surface for the ported main-process modules.
//
// ipcMain is a real registry: tv/main-process.js registers the unchanged
// src/ipc modules against it and routes window.electron calls to them.
// Everything the modules need from Electron is either provided here or
// deliberately absent (window/session/webContents machinery).

const { createLib } = require("./http-core.js");
const { Buffer } = require("./buffer.js");
const { bridge, callNative } = require("../../src/platform/tv/bridge.js");

const handlers = new Map();
const listeners = new Map();

// Some modules (IPTV) refuse a call that does not come from the main window's
// main frame, so the fake event has to look exactly like that.
const mainFrame = { id: 1, name: "main" };
const mainWindow = {
  isDestroyed: () => false,
  webContents: {
    id: 1,
    isDestroyed: () => false,
    mainFrame,
    send: (channel, payload) => bridge.emitLocal(channel, payload),
  },
};

function makeEvent() {
  return {
    sender: mainWindow.webContents,
    senderFrame: mainFrame,
    reply: (channel, payload) => bridge.emitLocal(channel, payload),
    returnValue: undefined,
  };
}

const ipcMain = {
  handle(channel, fn) {
    handlers.set(channel, fn);
  },
  handleOnce(channel, fn) {
    handlers.set(channel, fn);
  },
  removeHandler(channel) {
    handlers.delete(channel);
  },
  on(channel, fn) {
    const list = listeners.get(channel) || [];
    list.push(fn);
    listeners.set(channel, list);
    return ipcMain;
  },
  once(channel, fn) {
    return ipcMain.on(channel, fn);
  },
  removeAllListeners(channel) {
    if (channel) listeners.delete(channel);
    else listeners.clear();
    return ipcMain;
  },
  emit(channel, ...args) {
    for (const fn of listeners.get(channel) || []) fn(makeEvent(), ...args);
  },
};

const app = {
  getPath: (name) => `/virtual/${name}`,
  getAppPath: () => "/virtual/app",
  getVersion: () => bridge.boot()?.appVersion || "0.0.0",
  getName: () => "Streambert",
  isPackaged: true,
  on: () => app,
  once: () => app,
  whenReady: () => Promise.resolve(),
  quit: () => {},
};

const netLib = createLib("https:", { followRedirects: true });

const net = {
  request(options, callback) {
    return netLib.request(options, callback);
  },
  async fetch(url, init = {}) {
    const headers = {};
    const source = init.headers;
    if (source) {
      if (typeof source.forEach === "function" && !Array.isArray(source)) {
        source.forEach((value, key) => {
          headers[String(key)] = value;
        });
      } else if (Array.isArray(source)) {
        for (const [key, value] of source) headers[String(key)] = value;
      } else {
        Object.assign(headers, source);
      }
    }
    let bodyBase64 = null;
    if (init.body !== undefined && init.body !== null) {
      const bytes = typeof init.body === "string" ? Buffer.from(init.body, "utf8") : Buffer.from(init.body);
      bodyBase64 = bytes.toString("base64");
    }
    const result = await callNative(
      "http.request",
      {
        url: String(url),
        method: init.method || "GET",
        headers,
        bodyBase64,
        timeoutMs: 30000,
        followRedirects: true,
        maxBytes: 32 * 1024 * 1024,
      },
      { timeoutMs: 35000 },
    );
    const status = Number(result?.status) || 0;
    const bytes = result?.bodyBase64 ? Buffer.from(result.bodyBase64, "base64") : new Uint8Array(0);
    const empty = status === 204 || status === 304 || (status >= 100 && status < 200);
    return new Response(empty ? null : bytes, {
      status: status || 200,
      statusText: result?.statusText || "",
      headers: result?.headers || {},
    });
  },
};

const session = {
  defaultSession: {
    webRequest: {
      onBeforeRequest: () => {},
      onHeadersReceived: () => {},
      onResponseStarted: () => {},
    },
    setUserAgent: () => {},
    clearCache: async () => {},
  },
  fromPartition: () => session.defaultSession,
};

const shell = {
  openExternal: async () => {},
  showItemInFolder: () => {},
  openPath: async () => "",
};

const dialog = {
  showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
  showSaveDialog: async () => ({ canceled: true, filePath: undefined }),
  showMessageBox: async () => ({ response: 0 }),
};

const safeStorage = {
  isEncryptionAvailable: () => false,
  encryptString: (value) => Buffer.from(String(value), "utf8"),
  decryptString: (value) => Buffer.from(value).toString("utf8"),
};

const webContents = {
  fromId: () => null,
  getAllWebContents: () => [],
};

class BrowserWindow {
  static getAllWindows() {
    return [];
  }
}

module.exports = {
  app,
  ipcMain,
  net,
  session,
  shell,
  dialog,
  safeStorage,
  webContents,
  BrowserWindow,
  mainWindow,
  _internals: { handlers, listeners, makeEvent },
};
