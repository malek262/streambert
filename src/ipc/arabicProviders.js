"use strict";

const bundled = require("./arabicProviders.json");
const REMOTE_URL = "https://raw.githubusercontent.com/malek262/streambert-app/main/src/ipc/arabicProviders.json";
const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const MAX_BYTES = 64 * 1024;

function revision(value) {
  const match = typeof value === "string" && /^(\d{4}-\d{2}-\d{2})\.(\d{1,8})$/.exec(value);
  if (!match) return null;
  const time = Date.parse(match[1]);
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== match[1]) return null;
  return [time, Number(match[2])];
}

function compareVersions(a, b) {
  const x = revision(a);
  const y = revision(b);
  return x && y ? Math.sign(x[0] - y[0] || x[1] - y[1]) : NaN;
}

function domain(value) {
  return typeof value === "string" && value.length <= 253 &&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(value) &&
    !/\.(localhost|local|internal|home|lan)$/.test(value);
}

function origin(value) {
  return typeof value === "string" && value.startsWith("https://") && domain(value.slice(8));
}

// Accept a directory as a unit. A single malformed entry invalidates the update.
function normalizeProviders(data) {
  if (data?.schema !== 1 || !revision(data.version) || !data.providers ||
      typeof data.providers !== "object" || Array.isArray(data.providers)) return null;
  const providers = Object.create(null);
  for (const [id, raw] of Object.entries(data.providers)) {
    if (!/^[a-z][a-z0-9]{0,39}$/.test(id) || !Array.isArray(raw?.seeds) ||
        !raw.seeds.length || raw.seeds.length > 12 || !raw.seeds.every(origin)) return null;
    const { name = id, enabled = true, home = raw.seeds[0], landings = [] } = raw;
    if (!origin(home) || typeof enabled !== "boolean" || typeof name !== "string" ||
        !name.trim() || name.length > 80 || !Array.isArray(landings) || landings.length > 4) return null;
    for (const row of landings) {
      if (!domain(row?.domain) || typeof row.url !== "string" || !origin(row.url.replace(/\/$/, ""))) return null;
    }
    providers[id] = { id, name, home, enabled, seeds: [...new Set(raw.seeds)], landings };
  }
  if (!Object.keys(providers).length) return null;
  return { schema: 1, version: data.version, providers };
}

const BUILT_IN = normalizeProviders(bundled);
if (!BUILT_IN) throw new Error("Invalid bundled provider directory");
const validator = value => typeof value === "string" && /^(?:W\/)?"[!#-~]{1,200}"$/.test(value) ? value : null;

function createProviderRegistry({ store, request, now = Date.now, builtIn = bundled, log = () => {} } = {}) {
  const base = normalizeProviders(builtIn);
  const keys = Object.keys(base.providers);
  const compatible = file => file && keys.length === Object.keys(file.providers).length &&
    keys.every(id => file.providers[id]);
  let current = base;
  let etag = null;
  let lastCheckedAt = 0;
  let lastError = null;
  let inflight = null;
  try {
    // The validator and its exact payload share one atomic cache entry.
    const saved = JSON.parse(store?.get("directory") || "null");
    const file = normalizeProviders(saved?.file);
    if (compatible(file) && compareVersions(file.version, base.version) >= 0) {
      if (compareVersions(file.version, base.version) > 0) current = file;
      if (JSON.stringify(current) === JSON.stringify(file)) {
        etag = validator(saved.etag);
        lastCheckedAt = Number(saved.checkedAt) || 0;
      }
    }
  } catch { /* A corrupt profile starts with the packaged directory. */ }

  const status = () => ({
    version: current.version, source: current === base ? "built-in" : "remote",
    lastCheckedAt, lastError,
    providers: Object.values(current.providers).map(({ id, name, home, enabled, seeds }) =>
      ({ id, name, home, enabled, seeds: [...seeds] })),
  });

  async function check() {
    try {
      const res = await request(REMOTE_URL, {
        headers: { Accept: "application/json", ...(etag ? { "If-None-Match": etag } : {}) },
        timeoutMs: 15000, maxBytes: MAX_BYTES, followRedirects: false,
      });
      let updated = false;
      let older = false;
      if (res.status === 200) {
        const file = normalizeProviders(JSON.parse(res.body));
        if (!compatible(file)) throw new Error("Invalid provider directory");
        const delta = compareVersions(file.version, current.version);
        older = delta < 0;
        if (delta === 0 && JSON.stringify(current) !== JSON.stringify(file)) {
          throw new Error("Directory changes require a newer revision");
        }
        if (delta > 0) {
          current = file;
          updated = true;
        }
        if (!older) etag = validator(res.headers?.etag);
      } else if (res.status !== 304 || !etag) throw new Error(`HTTP ${res.status}`);
      lastError = null;
      lastCheckedAt = now();
      try {
        store?.set("directory", JSON.stringify({ file: current, etag, checkedAt: lastCheckedAt }));
      } catch { log("providers: directory cache unavailable"); }
      return { ...status(), ok: true, checked: true, updated, older, notModified: !updated && !older };
    } catch (error) {
      lastCheckedAt = now();
      lastError = error instanceof SyntaxError ? "Invalid provider directory" : String(error.message).slice(0, 160);
      return { ...status(), ok: false, checked: true, updated: false, error: lastError };
    }
  }

  function refresh({ force = false } = {}) {
    if (inflight) return inflight;
    const age = now() - lastCheckedAt;
    if (!force && lastCheckedAt && age >= 0 && age < (lastError ? 3600000 : CHECK_INTERVAL_MS)) {
      return Promise.resolve({ ...status(), ok: !lastError, checked: false, updated: false });
    }
    inflight = check().finally(() => { inflight = null; });
    return inflight;
  }

  return {
    status, refresh,
    seedsFor: id => [...(current.providers[id]?.seeds || [])],
    landingsFor: id => current.providers[id]?.landings || [],
    isEnabled: id => current.providers[id]?.enabled !== false,
    version: () => current.version,
  };
}

module.exports = { createProviderRegistry, normalizeProviders, compareVersions, BUILT_IN, CHECK_INTERVAL_MS, REMOTE_URL };
