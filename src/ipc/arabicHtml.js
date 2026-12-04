// ── Small HTML helpers for the provider parsers ──────────────────────────────
// Pure, dependency-free, unit-tested through the parser tests.

const {
  cleanText,
  decodeEntities,
  looksLikeUrl,
  slugToText,
} = require("./arabicTitle.js");

/** JSON.parse that never throws. Accepts a string or an already-parsed value. */
function safeJsonParse(value) {
  if (value == null) return null;
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

/** Resolve a possibly relative href against a base URL. */
function absoluteUrl(base, href) {
  if (!href) return null;
  const raw = decodeEntities(String(href).trim());
  if (/^https?:\/\//i.test(raw)) return raw;
  if (!base) return raw;
  try {
    return new URL(raw, base).href;
  } catch {
    return raw;
  }
}

/** Read one attribute out of a tag's attribute string. */
function attr(attrs, name) {
  if (!attrs) return null;
  const re = new RegExp(`${name}\\s*=\\s*"([^"]*)"`, "i");
  const dq = attrs.match(re);
  if (dq) return decodeEntities(dq[1]);
  const sq = attrs.match(new RegExp(`${name}\\s*=\\s*'([^']*)'`, "i"));
  return sq ? decodeEntities(sq[1]) : null;
}

/**
 * Every <a> in a document, with its href, attribute string, inner HTML and a
 * best-effort human title (anchor text → img alt → title attr → slug).
 */
function collectAnchors(html) {
  const out = [];
  const re = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(String(html ?? "")))) {
    const attrs = m[1];
    const inner = m[2];
    const imgAlt = inner.match(/alt\s*=\s*"([^"]*)"/i)?.[1] ?? null;
    const text = cleanText(inner);
    const href = attr(attrs, "href");
    out.push({
      href,
      attrs,
      inner,
      text,
      imgAlt: imgAlt ? decodeEntities(imgAlt) : null,
      titleAttr: attr(attrs, "title"),
      slugTitle: href ? slugToText(href.split("/").filter(Boolean).pop() || "") : "",
    });
  }
  return out;
}

/**
 * Best human-readable label for an anchor.
 * Card anchors often wrap the title *and* the plot/description in the same
 * element, so the thumbnail alt / title attribute (which carry only the title)
 * win over the anchor text; the text is truncated as a last resort.
 */
function anchorTitle(anchor) {
  const candidates = [
    anchor.imgAlt,
    anchor.titleAttr,
    anchor.text,
    anchor.slugTitle,
  ];
  for (const candidate of candidates) {
    const text = cleanText(candidate);
    if (!text || text.length < 2) continue;
    // decorative anchors ("-->", "▶", "play") and bare file names carry no title
    if (!/[\p{L}\p{N}]/u.test(text)) continue;
    if (/^(watch|play|تحميل|مشاهدة|download)$/i.test(text)) continue;
    if (looksLikeUrl(text)) continue;
    return text.length > 160 ? `${text.slice(0, 160)}…` : text;
  }
  return null;
}

/** Content of <meta name="…" content="…">. */
function metaContent(html, name) {
  const re = new RegExp(
    `<meta[^>]+name=["']${name}["'][^>]*content=["']([^"']*)["']`,
    "i",
  );
  const m = String(html ?? "").match(re);
  if (m) return decodeEntities(m[1]);
  const swapped = String(html ?? "").match(
    new RegExp(
      `<meta[^>]+content=["']([^"']*)["'][^>]*name=["']${name}["']`,
      "i",
    ),
  );
  return swapped ? decodeEntities(swapped[1]) : null;
}

/** All JSON-LD objects embedded in a document (flattened, @graph aware). */
function extractJsonLd(html) {
  const out = [];
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(String(html ?? "")))) {
    const parsed = safeJsonParse(m[1].trim());
    if (!parsed) continue;
    const push = (value) => {
      if (Array.isArray(value)) value.forEach(push);
      else if (value && typeof value === "object") {
        if (Array.isArray(value["@graph"])) value["@graph"].forEach(push);
        out.push(value);
      }
    };
    push(parsed);
  }
  return out;
}

/** Deep search for the first string value of `key` inside JSON-LD objects. */
function findJsonLdValue(objects, key) {
  const seen = new Set();
  const walk = (value) => {
    if (!value || typeof value !== "object" || seen.has(value)) return null;
    seen.add(value);
    if (typeof value[key] === "string") return value[key];
    for (const child of Object.values(value)) {
      const found = walk(child);
      if (found) return found;
    }
    return null;
  };
  for (const object of objects || []) {
    const found = walk(object);
    if (found) return found;
  }
  return null;
}

/** First absolute URL in a document that matches `test`. */
function findUrl(html, test) {
  const re = /https?:\/\/[^"'\\\s<>]+/gi;
  let m;
  while ((m = re.exec(String(html ?? "")))) {
    const url = m[0].replace(/[),.;]+$/, "");
    if (!test || test(url)) return url;
  }
  return null;
}

module.exports = {
  safeJsonParse,
  absoluteUrl,
  attr,
  collectAnchors,
  anchorTitle,
  metaContent,
  extractJsonLd,
  findJsonLdValue,
  findUrl,
};
