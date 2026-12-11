// Public directory metadata only. No access to raw playlists or streams.
const { createHash } = require("node:crypto");

const BASE = "https://tv.nontongo.win";
const SOURCE_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const LOGO_HOSTS = new Set([
  "upload.wikimedia.org", "i.imgur.com", "images.pluto.tv",
  "static.wikia.nocookie.net", "a.espncdn.com", "jiotvimages.cdn.jio.com",
  "d3b6luslimvglo.cloudfront.net",
]);

const text = (value, max = 150) => typeof value === "string"
  ? value.slice(0, max).replace(/[\p{Cc}\p{Bidi_Control}]/gu, " ").trim()
  : "";

function isSourceId(value) {
  return typeof value === "string" && SOURCE_ID.test(value);
}

/** Use the directory's numbered URL, never its positional `ch-N` IDs. */
function parseEmbed(value, sourceId, defaultId) {
  if (typeof value !== "string" || value.length > 250 || value.includes("#")) return null;
  try {
    const url = new URL(value);
    if (url.origin !== BASE || url.username || url.password ||
        !/^\/embed\/channel\/[1-9]\d{0,5}$/.test(url.pathname)) return null;
    if (!url.search) return !sourceId || sourceId === defaultId ? `${BASE}${url.pathname}` : null;
    const match = /^\?source=([a-z0-9][a-z0-9-]{0,39})$/.exec(url.search);
    return match && (!sourceId || match[1] === sourceId) ? url.href : null;
  } catch {
    return null;
  }
}

function normalizeSources(payload) {
  if (!Array.isArray(payload?.sources)) throw new Error("Invalid playlist directory");
  const sources = new Map();
  for (const row of payload.sources.slice(0, 200)) {
    if (!isSourceId(row?.id) || sources.has(row.id) || !["category", "country"].includes(row.kind)) continue;
    sources.set(row.id, { id: row.id, kind: row.kind, name: text(row.name) || row.id, icon: text(row.icon, 12) });
  }
  if (!sources.size) throw new Error("Empty playlist directory");
  const defaultId = sources.has(payload.default) ? payload.default : sources.keys().next().value;
  return { defaultId, sources: [...sources.values()] };
}

const languageCodes = new Map();
function languageCode(value) {
  const code = text(value, 20).toLowerCase().replace("_", "-");
  if (!/^[a-z]{2,3}(?:-[a-z]{2,4})?$/.test(code)) return null;
  if (!languageCodes.has(code)) {
    try {
      const { language } = new Intl.Locale(code);
      languageCodes.set(code, ["und", "mul", "zxx"].includes(language) ? null : language);
    } catch {
      languageCodes.set(code, null);
    }
  }
  return languageCodes.get(code);
}

const languagesOf = (value) => [...new Set((Array.isArray(value) ? value : text(value, 100).split(/[;,|]/))
  .slice(0, 12).map((entry) => languageCode(text(entry))).filter(Boolean))];

const countryCode = (value) => {
  const code = text(value, 10).toLowerCase();
  return /^[a-z]{2}$/.test(code) ? code === "uk" ? "gb" : code : "";
};

function logoUrl(value) {
  if (typeof value !== "string" || value.length > 1500) return null;
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && !url.port && !url.username && !url.password && LOGO_HOSTS.has(url.hostname)) return url.href;
  } catch { /* text fallback */ }
  return null;
}

function normalizeChannels(payload, sourceId, defaultId) {
  if (!Array.isArray(payload?.channels)) throw new Error("Invalid channel list");
  const byEmbed = new Map();
  for (const row of payload.channels.slice(0, 5000)) {
    const embed = parseEmbed(row?.embed, sourceId, defaultId);
    if (!embed) continue;
    const rawName = text(row.name, 400);
    const name = text(rawName
      .replace(/^like Gecko\).*?\bgroup-title="[^"]*",\s*/i, "")
      .replace(/\s*\[(?:geo-blocked|not 24\/7)\]/gi, ""));
    if (!name) continue;
    const country = countryCode(row.country);
    const identity = JSON.stringify([sourceId, embed, name, country]);
    const key = createHash("sha256").update(identity).digest("hex").slice(0, 24);
    if (byEmbed.has(embed)) {
      if (byEmbed.get(embed)?.key !== key) byEmbed.set(embed, null);
      continue;
    }
    const quality = text(row.quality, 12);
    byEmbed.set(embed, {
      key, embed, name, country,
      // The site's own plate: playback identity is checked against this text.
      displayName: text(rawName, 200),
      logo: logoUrl(row.logo),
      groups: [...new Set(text(row.group, 200).split(";").map((group) => text(group, 50)).filter(Boolean))],
      quality: /^(?:\d{3,4}[pi]|[248]k|U?HD|SD|FHD)$/i.test(quality) ? quality : "",
      languages: languagesOf(row.lang),
      geoBlocked: /\[geo-blocked\]/i.test(rawName),
      limitedHours: /\[not 24\/7\]/i.test(rawName),
    });
  }
  return [...byEmbed.values()].filter(Boolean);
}

const nameKey = (name) => text(name).normalize("NFKC").toLowerCase().replace(/\s+/g, " ");

/**
 * Match the public IPTV-org station/feed metadata by name and country. A bare
 * station name is usable only if all its feeds agree; named variants can match
 * a specific feed. Conflicting matches stay unknown, never country guesses.
 */
function createLanguageIndex(channels, feeds) {
  if (!Array.isArray(channels) || !Array.isArray(feeds)) throw new Error("Invalid language directory");
  const byStation = new Map();
  for (const feed of feeds) {
    if (typeof feed?.channel !== "string") continue;
    const list = byStation.get(feed.channel) || [];
    list.push(feed);
    byStation.set(feed.channel, list);
  }

  const index = new Map();
  function add(country, name, codes) {
    const normalized = nameKey(name);
    if (!normalized) return;
    const key = `${country}:${normalized}`;
    const value = codes.join(";");
    // Unknown entries are kept so they can invalidate an ambiguous match.
    index.set(key, !index.has(key) || index.get(key) === value ? value : "");
  }
  for (const channel of channels) {
    const country = countryCode(channel?.country);
    if (!country) continue;
    const variants = (byStation.get(channel.id) || []).map((feed) => ({
      names: [feed.name, feed.id, ...(Array.isArray(feed.alt_names) ? feed.alt_names : [])],
      codes: languagesOf(feed.languages).sort(),
    }));
    const names = [channel.name, ...(Array.isArray(channel.alt_names) ? channel.alt_names : [])];
    const common = variants[0]?.codes || [];
    const defaultCodes = variants.every(({ codes }) => codes.join(";") === common.join(";")) ? common : [];
    for (const name of names) {
      if (typeof name !== "string" || !name) continue;
      add(country, name, defaultCodes);
      for (const variant of variants) {
        for (const feed of variant.names) {
          if (typeof feed !== "string" || !feed) continue;
          add(country, `${name} ${feed}`, variant.codes);
          add(country, `${name} (${feed})`, variant.codes);
        }
      }
    }
  }
  return (row) => {
    const value = index.get(`${countryCode(row.country)}:${nameKey(row.name)}`);
    return value ? value.split(";") : [];
  };
}

module.exports = { BASE, isSourceId, parseEmbed, normalizeSources, normalizeChannels, createLanguageIndex };
