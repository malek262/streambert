"use strict";
// Virtual in-memory filesystem for the ported main-process modules.
//
// Their disk use is caches (arabic cache, mdblist/imdb cache, subtitle temp
// files) plus the IPTV playlist store. Nothing here survives a restart; the
// durable state of the app lives in localStorage and the native user-state
// mirror, exactly as on desktop.

const path = require("./path.js");
const { Buffer } = require("./buffer.js");

const files = new Map(); // absolute path -> { data: Uint8Array, mtimeMs }
const dirs = new Set(["/", "/virtual"]);

const abs = (value) => path.resolve(String(value ?? ""));

function ensureDir(dir) {
  let current = abs(dir);
  const parts = current.split("/").filter(Boolean);
  let built = "";
  dirs.add("/");
  for (const part of parts) {
    built += `/${part}`;
    dirs.add(built);
  }
  return current;
}

function statFor(target) {
  const key = abs(target);
  if (files.has(key)) {
    const entry = files.get(key);
    return {
      isFile: () => true,
      isDirectory: () => false,
      isSymbolicLink: () => false,
      size: entry.data.length,
      mtimeMs: entry.mtimeMs,
      mode: 0o600,
    };
  }
  if (dirs.has(key)) {
    return {
      isFile: () => false,
      isDirectory: () => true,
      isSymbolicLink: () => false,
      size: 0,
      mtimeMs: 0,
      mode: 0o700,
    };
  }
  return null;
}

function notFound(target) {
  const error = new Error(`ENOENT: no such file or directory, open '${target}'`);
  error.code = "ENOENT";
  return error;
}

const fs = {
  existsSync(target) {
    return statFor(target) !== null;
  },
  statSync(target) {
    const stat = statFor(target);
    if (!stat) throw notFound(target);
    return stat;
  },
  lstatSync(target) {
    return fs.statSync(target);
  },
  statfsSync() {
    return { bsize: 4096, blocks: 1 << 20, bfree: 1 << 19, bavail: 1 << 19, files: 1 << 16, ffree: 1 << 16 };
  },
  readFileSync(target, options) {
    const entry = files.get(abs(target));
    if (!entry) throw notFound(target);
    const encoding = typeof options === "string" ? options : options?.encoding;
    return encoding ? Buffer.from(entry.data).toString(encoding) : Buffer.from(entry.data);
  },
  writeFileSync(target, data, options) {
    const key = abs(target);
    ensureDir(path.dirname(key));
    const bytes =
      typeof data === "string"
        ? Buffer.from(data, typeof options === "string" ? options : options?.encoding || "utf8")
        : Buffer.from(data);
    files.set(key, { data: new Uint8Array(bytes), mtimeMs: Date.now() });
  },
  appendFileSync(target, data) {
    const key = abs(target);
    const previous = files.get(key)?.data;
    const next = previous ? Buffer.concat([Buffer.from(previous), Buffer.from(data)]) : Buffer.from(data);
    files.set(key, { data: new Uint8Array(next), mtimeMs: Date.now() });
  },
  unlinkSync(target) {
    const key = abs(target);
    if (!files.has(key)) throw notFound(target);
    files.delete(key);
  },
  renameSync(from, to) {
    const entry = files.get(abs(from));
    if (!entry) throw notFound(from);
    files.set(abs(to), entry);
    files.delete(abs(from));
  },
  mkdirSync(target, options) {
    const key = abs(target);
    if (dirs.has(key)) {
      if (options?.recursive) return;
      const error = new Error(`EEXIST: file already exists, mkdir '${target}'`);
      error.code = "EEXIST";
      throw error;
    }
    ensureDir(key);
  },
  mkdtempSync(prefix) {
    const key = `${abs(prefix)}${Math.random().toString(36).slice(2, 10)}`;
    ensureDir(key);
    return key;
  },
  readdirSync(target) {
    const key = abs(target);
    const out = new Set();
    for (const file of files.keys()) {
      if (path.dirname(file) === key) out.add(path.basename(file));
    }
    for (const dir of dirs) {
      if (dir !== key && path.dirname(dir) === key) out.add(path.basename(dir));
    }
    return [...out];
  },
  openSync() {
    return 0;
  },
  closeSync() {},
  fsyncSync() {},
  chmodSync() {},
  realpathSync(target) {
    return abs(target);
  },
  rmSync(target, options) {
    const key = abs(target);
    if (files.has(key)) {
      files.delete(key);
      return;
    }
    if (dirs.has(key)) {
      if (!options?.recursive) {
        const error = new Error(`ENOTEMPTY: directory not empty, rm '${target}'`);
        error.code = "ENOTEMPTY";
        throw error;
      }
      for (const file of [...files.keys()]) if (file.startsWith(`${key}/`)) files.delete(file);
      for (const dir of [...dirs]) if (dir === key || dir.startsWith(`${key}/`)) dirs.delete(dir);
      return;
    }
    if (!options?.force) throw notFound(target);
  },
  createWriteStream() {
    throw new Error("fs.createWriteStream is not available on Android TV");
  },
  createReadStream() {
    throw new Error("fs.createReadStream is not available on Android TV");
  },
  promises: {
    async stat(target) {
      return fs.statSync(target);
    },
    async readFile(target, options) {
      return fs.readFileSync(target, options);
    },
    async writeFile(target, data, options) {
      return fs.writeFileSync(target, data, options);
    },
    async mkdir(target, options) {
      return fs.mkdirSync(target, options);
    },
    async rm(target, options) {
      return fs.rmSync(target, options);
    },
    async unlink(target) {
      return fs.unlinkSync(target);
    },
    async readdir(target) {
      return fs.readdirSync(target);
    },
  },
};

module.exports = fs;
module.exports.default = fs;
