// ── IPC: user-state mirror ───────────────────────────────────────────────────
// localStorage is the renderer's working store, but it shares one 5 MB quota
// with every cache and it can be wiped by a failed write. This module keeps a
// second, atomic copy of the user data (watch events, watchlist, progress,
// layout) in userData, so a quota failure or a cleared profile cannot lose it.
//
// Writes go to a temporary file first and are renamed into place, so a crash
// mid-write can never leave a truncated file behind.

const { ipcMain, app } = require("electron");
const fs = require("fs");
const path = require("path");

const FILE_NAME = "user-state.json";
const TMP_NAME = "user-state.json.tmp";
const MAX_BYTES = 8 * 1024 * 1024; // generous, but bounded

// Only these keys are accepted from the renderer. Anything else is dropped, so
// a compromised renderer cannot turn this into an arbitrary file writer.
const ALLOWED_KEYS = new Set([
  "watchEvents",
  "saved",
  "savedOrder",
  "progress",
  "continueDismissed",
  "hiddenTitles",
  "homeRowOrder",
  "homeRowVisible",
  "homeRowLabels",
  "homeCustomRows",
  "homeRemovedRows",
  "homeViewMode",
  "librarySort",
  "searchHistory",
  "startPage",
]);

const statePath = () => path.join(app.getPath("userData"), FILE_NAME);
const tmpPath = () => path.join(app.getPath("userData"), TMP_NAME);

function sanitize(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const out = {};
  for (const [key, value] of Object.entries(data)) {
    if (!ALLOWED_KEYS.has(key)) continue;
    if (value === undefined) continue;
    out[key] = value;
  }
  return out;
}

function readState() {
  try {
    const raw = fs.readFileSync(statePath(), "utf8");
    if (raw.length > MAX_BYTES) return null;
    const parsed = JSON.parse(raw);
    return sanitize(parsed);
  } catch {
    return null;
  }
}

function writeState(data) {
  const clean = sanitize(data);
  if (!clean) return false;
  const payload = JSON.stringify({ version: 1, savedAt: Date.now(), data: clean });
  if (payload.length > MAX_BYTES) return false;
  const tmp = tmpPath();
  try {
    // wx = fail if the temp file already exists: no symlink / pre-created file
    // can be used to redirect the write.
    const fd = fs.openSync(tmp, "wx", 0o600);
    try {
      fs.writeFileSync(fd, payload);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, statePath());
    return true;
  } catch {
    try {
      fs.unlinkSync(tmp);
    } catch {}
    return false;
  }
}

function register() {
  ipcMain.handle("load-user-state", () => readState()?.data || null);
  ipcMain.handle("save-user-state", (_event, data) => writeState(data));
  ipcMain.handle("clear-user-state", () => {
    try {
      fs.unlinkSync(statePath());
    } catch {}
    return true;
  });
}

module.exports = { register, readState, writeState };
