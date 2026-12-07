// ── Renderer logger ──────────────────────────────────────────────────────────
// A tiny buffer that flushes to the local log file in the main process. It
// never sends anything over the network: the file lives in userData and is
// only read by "Export diagnostics".

const MAX_BUFFER = 200;
const FLUSH_MS = 2000;

let buffer = [];
let timer = null;

function scheduleFlush() {
  if (timer || typeof window === "undefined") return;
  timer = setTimeout(flush, FLUSH_MS);
}

function flush() {
  timer = null;
  if (!buffer.length) return;
  const entries = buffer;
  buffer = [];
  try {
    window.electron?.writeLog?.(entries)?.catch?.(() => {});
  } catch {
    // logging must never throw into the app
  }
}

function log(level, message, context = null) {
  if (buffer.length >= MAX_BUFFER) buffer.shift();
  buffer.push({ level, message: String(message), context });
  scheduleFlush();
}

export const logger = {
  debug: (message, context) => log("debug", message, context),
  info: (message, context) => log("info", message, context),
  warn: (message, context) => log("warn", message, context),
  error: (message, context) => log("error", message, context),
  flush,
};

/** Collect the log tail plus environment facts for a support bundle. */
export async function collectDiagnostics() {
  const { storage } = await import("./storage");
  let logTail = [];
  try {
    logTail = (await window.electron?.readLog?.(400)) || [];
  } catch {}
  const usage = storage.usage();
  return {
    generatedAt: new Date().toISOString(),
    userAgent: navigator.userAgent,
    platform: navigator.platform,
    language: navigator.language,
    storage: {
      totalBytes: usage.total,
      largestKeys: Object.entries(usage.byKey)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 12),
    },
    log: logTail,
  };
}
