// ── IPC: local diagnostics log ───────────────────────────────────────────────
// The renderer swallows errors in dozens of `catch {}` blocks, which makes
// support impossible. This writes a small rotating log file in userData (no
// telemetry, nothing leaves the machine) and can export a diagnostics bundle.

const { ipcMain, app } = require("electron");
const fs = require("fs");
const path = require("path");

const MAX_BYTES = 512 * 1024; // rotate at 512 KB
const MAX_LINES_PER_CALL = 50;

const logDir = () => path.join(app.getPath("userData"), "logs");
const logPath = () => path.join(logDir(), "streambert.log");

function rotateIfNeeded(file) {
  try {
    const stat = fs.statSync(file);
    if (stat.size < MAX_BYTES) return;
    fs.renameSync(file, `${file}.1`);
  } catch {}
}

function append(entries) {
  const lines = (Array.isArray(entries) ? entries : [entries])
    .slice(0, MAX_LINES_PER_CALL)
    .map((entry) => {
      const level = String(entry?.level || "info").toUpperCase();
      const message = String(entry?.message || "").replace(/[\r\n]+/g, " ").slice(0, 2000);
      const context = entry?.context ? ` ${JSON.stringify(entry.context).slice(0, 2000)}` : "";
      return `${new Date().toISOString()} [${level}] ${message}${context}`;
    })
    .filter(Boolean);
  if (!lines.length) return false;
  try {
    fs.mkdirSync(logDir(), { recursive: true });
    const file = logPath();
    rotateIfNeeded(file);
    fs.appendFileSync(file, `${lines.join("\n")}\n`, { mode: 0o600 });
    return true;
  } catch {
    return false;
  }
}

function readTail(limit = 500) {
  try {
    const raw = fs.readFileSync(logPath(), "utf8");
    return raw.split("\n").filter(Boolean).slice(-limit);
  } catch {
    return [];
  }
}

function register() {
  ipcMain.handle("write-log", (_event, entries) => append(entries));
  ipcMain.handle("read-log", (_event, limit) => readTail(Number(limit) || 500));
  ipcMain.handle("clear-log", () => {
    try {
      fs.rmSync(logDir(), { recursive: true, force: true });
    } catch {}
    return true;
  });
}

module.exports = { register, append, readTail, logPath };
