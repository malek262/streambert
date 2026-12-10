// ── IPC: embed-source health probe ───────────────────────────────────────────
// These providers rotate their domains, and a plain client often gets a 403 or
// a bot check from a host that works fine inside a real browser. So the probe
// only reports a *host-level* failure (DNS, TLS, connection, 5xx): anything the
// host answers means it is alive. The renderer marks a source unavailable after
// repeated failures instead of silently swapping the user to another server.

"use strict";

const { request } = require("./arabicHttp");
const { isHostFailure } = require("./arabicDomains");

const BROWSER_HEADERS = {
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Sec-Fetch-Dest": "document",
  "Sec-Fetch-Mode": "navigate",
  "Sec-Fetch-Site": "none",
  "Sec-Fetch-User": "?1",
  "Upgrade-Insecure-Requests": "1",
  "sec-ch-ua": '"Chromium";v="131", "Not_A Brand";v="24"',
  "sec-ch-ua-mobile": "?0",
  "sec-ch-ua-platform": '"Windows"',
};

/**
 * @param {string} url an absolute http(s) URL on the provider's host
 * @returns {Promise<{ok: boolean, status: number, reason: string|null}>}
 */
async function checkSourceHealth(url) {
  let target;
  try {
    target = new URL(String(url || ""));
  } catch {
    return { ok: false, status: 0, reason: "invalid url" };
  }
  if (target.protocol !== "https:" && target.protocol !== "http:") {
    return { ok: false, status: 0, reason: "blocked protocol" };
  }

  try {
    const res = await request(`${target.origin}/`, {
      method: "GET",
      discardBody: true,
      timeoutMs: 8000,
      maxRedirects: 3,
      headers: BROWSER_HEADERS,
    });
    if (res.status >= 500) {
      return { ok: false, status: res.status, reason: `HTTP ${res.status}` };
    }
    return { ok: true, status: res.status, reason: null };
  } catch (error) {
    if (isHostFailure(error)) {
      return { ok: false, status: 0, reason: String(error?.message || error).slice(0, 120) };
    }
    // A redirect loop or a blocked address is not proof the host is down.
    return { ok: true, status: 0, reason: null };
  }
}

function register() {
  let ipcMain = null;
  try {
    ({ ipcMain } = require("electron"));
  } catch {
    return;
  }
  if (!ipcMain?.handle) return;
  ipcMain.handle("check-source-health", async (_event, args = {}) =>
    checkSourceHealth(typeof args === "string" ? args : args?.url),
  );
}

module.exports = { register, checkSourceHealth };
