// ── Arabic / general title helpers ───────────────────────────────────────────
// Pure module: no DOM, no network, no Electron. Used by the title-resolved
// source tier (see src/ipc/arabicSources.js) to turn a TMDB title into a query,
// and a provider's result title back into a comparable, structured value.
//
// Everything here is unit-tested in test/arabic-title.test.mjs.

// ── Text utilities ───────────────────────────────────────────────────────────

const HTML_ENTITIES = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#039;": "'",
  "&#39;": "'",
  "&apos;": "'",
  "&nbsp;": " ",
};

function decodeEntities(text) {
  return String(text ?? "").replace(
    /&(?:amp|lt|gt|quot|apos|nbsp|#0?39);/gi,
    (m) => HTML_ENTITIES[m.toLowerCase()] ?? m,
  );
}

function stripHtml(html) {
  return decodeEntities(
    String(html ?? "")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]*>/g, " "),
  );
}

function cleanText(text) {
  return decodeEntities(String(text ?? ""))
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const ARABIC_INDIC = {
  "٠": "0",
  "١": "1",
  "٢": "2",
  "٣": "3",
  "٤": "4",
  "٥": "5",
  "٦": "6",
  "٧": "7",
  "٨": "8",
  "٩": "9",
  "۰": "0",
  "۱": "1",
  "۲": "2",
  "۳": "3",
  "۴": "4",
  "۵": "5",
  "۶": "6",
  "۷": "7",
  "۸": "8",
  "۹": "9",
};

/** Arabic-Indic and Persian digits → ASCII digits. */
function toAsciiDigits(text) {
  return String(text ?? "").replace(/[٠-٩۰-۹]/g, (d) => ARABIC_INDIC[d] ?? d);
}

/** Decode a percent-encoded slug; never throws. */
function safeDecodeUri(text) {
  const raw = String(text ?? "");
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** "مشاهدة-فيلم-باب-الحارة" → "مشاهدة فيلم باب الحارة" */
function slugToText(slug) {
  return safeDecodeUri(String(slug ?? ""))
    .replace(/[_\-+]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** True for values that are URLs / hostnames rather than titles. */
function looksLikeUrl(text) {
  const value = String(text ?? "").trim();
  if (!value) return false;
  if (/^(https?:)?\/\//i.test(value)) return true;
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/|$)/i.test(value)) return true;
  return /\.(html?|php|aspx)$/i.test(value);
}

// ── Normalisation ────────────────────────────────────────────────────────────

// tashkeel + tatweel + Quranic marks
const DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;

// Words that carry no title information on these sites.
const NOISE_WORDS = [
  "فيلم",
  "افلام",
  "مسلسل",
  "مسلسلات",
  "انمي",
  "انيميشن",
  "مشاهده",
  "مشاهدة",
  "تحميل",
  "مترجم",
  "مترجمه",
  "مدبلج",
  "مدبلجه",
  "دبلجه",
  "اون لاين",
  "اونلاين",
  "كامل",
  "كامله",
  "جميع",
  "الحلقات",
  "حلقات",
  "و",
  "the",
  "a",
  "an",
  "of",
  "movie",
  "film",
  "series",
  "season",
  "episode",
  "ep",
  "watch",
  "online",
  "hd",
  "web",
  "dl",
  "webrip",
  "webdl",
  "bluray",
  "brrip",
  "dvdrip",
  "x264",
  "h264",
  "aac",
  "akwam",
  "akwamnet",
  "mycima",
  "wecima",
  "faselhd",
  "shahid4u",
  "lodynet",
  "alooytv",
  "cinemana",
  "cinamana",
];

/**
 * Normalise a title for comparison: HTML stripped, digits unified, Arabic
 * diacritics removed, alef/ta-marbuta/ya variants folded, season/episode/year
 * markers and site noise words dropped, punctuation collapsed.
 */
function normalizeArabicTitle(text) {
  let s = cleanText(text);
  s = toAsciiDigits(s);
  s = s.replace(DIACRITICS, "");
  s = s.replace(/[\u0623\u0625\u0622\u0671]/g, "\u0627"); // أ إ آ ٱ → ا
  s = s.replace(/\u0629/g, "\u0647"); // ة → ه
  s = s.replace(/\u0649/g, "\u064A"); // ى → ي
  s = s.replace(/\u0624/g, "\u0648"); // ؤ → و
  s = s.replace(/\u0626/g, "\u064A"); // ئ → ي
  s = s.toLowerCase();

  // season / episode / part markers (numbers and ordinal words)
  s = s.replace(
    /(?:الموسم|موسم|season)\s*[-:]*\s*(?:ال)?[0-9]+(?:\s*[-–]\s*[0-9]+)?/g,
    " ",
  );
  s = s.replace(
    /(?:الموسم|موسم|season)\s*[-:]*\s*(?:ال)?[\u0600-\u06FF]+(?:\s+و[\u0600-\u06FF]+)?(?:\s+عشر)?/g,
    " ",
  );
  s = s.replace(
    /(?:الحلقه|حلقه|الحلقة|حلقة|episode|ep)\s*#?\s*(?:ال)?[0-9]+/g,
    " ",
  );
  s = s.replace(
    /(?:الحلقه|حلقه|الحلقة|حلقة|episode|ep)\s*#?\s*(?:ال)?[\u0600-\u06FF]+(?:\s+و[\u0600-\u06FF]+)?(?:\s+عشر)?/g,
    " ",
  );
  s = s.replace(/\b(?:s|e|ep)\s*[0-9]{1,3}\b/g, " ");
  // A title can *be* a year ("1917", "2012"): the year is only noise when
  // something else is left after removing it.
  const yearTokens = s.match(/\b(?:19|20)[0-9]{2}\b/g) || [];
  s = s.replace(/\b(?:19|20)[0-9]{2}\b/g, " ");
  // quality / release tags
  s = s.replace(/\b[0-9]{3,4}p\b/g, " ");
  s = s.replace(/\b(?:web-?dl|web-?rip|bluray|brrip|dvdrip|hdtv|x264|h264|aac)\b/g, " ");

  for (const word of NOISE_WORDS) {
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // Arabic proclitics (ل و ب ف ك) and the definite article stick to the word:
    // "لمسلسل", "المسلسل", "بفيلم" must be dropped like the bare forms.
    s = s.replace(new RegExp(`(^|\\s)(?:ال)?[لوبفك]?${escaped}(?=\\s|$)`, "g"), " ");
  }

  // punctuation / separators
  s = s.replace(/[^\u0600-\u06FFa-z0-9\s]/g, " ");
  s = s.replace(/\s+/g, " ").trim();
  // Some cards append the whole plot to the title; the name always comes first.
  const tokens = s.split(" ");
  if (tokens.length > 16) s = tokens.slice(0, 16).join(" ");
  if (!s && yearTokens.length) return yearTokens[0];
  return s;
}

// ── Arabic ordinals ──────────────────────────────────────────────────────────
// Values are written in *normalised* form (ة→ه, ى→ي, أ→ا).

const ORD_UNITS = {
  // masculine
  الاول: 1,
  الثاني: 2,
  الثالث: 3,
  الرابع: 4,
  الخامس: 5,
  السادس: 6,
  السابع: 7,
  الثامن: 8,
  التاسع: 9,
  العاشر: 10,
  // feminine
  الاولي: 1,
  الثانيه: 2,
  الثالثه: 3,
  الرابعه: 4,
  الخامسه: 5,
  السادسه: 6,
  السابعه: 7,
  الثامنه: 8,
  التاسعه: 9,
  العاشره: 10,
  // bare forms occasionally used
  اول: 1,
  ثاني: 2,
  ثالث: 3,
  رابع: 4,
  خامس: 5,
  سادس: 6,
  سابع: 7,
  ثامن: 8,
  تاسع: 9,
  عاشر: 10,
};

const ORD_TENS = {
  العشرون: 20,
  العشرين: 20,
  الثلاثون: 30,
  الثلاثين: 30,
  الاربعون: 40,
  الاربعين: 40,
  الخمسون: 50,
  الخمسين: 50,
  الستون: 60,
  الستين: 60,
  سبعون: 70,
  ثمانون: 80,
  تسعون: 90,
};

const TEEN_UNITS = {
  الحادي: 1,
  الثاني: 2,
  الثالث: 3,
  الرابع: 4,
  الخامس: 5,
  السادس: 6,
  السابع: 7,
  الثامن: 8,
  التاسع: 9,
  العاشر: 10,
};

// Units used in compound phrases ("الحادي والعشرون" = 21)
const COMPOUND_UNITS = {
  ...ORD_UNITS,
  ...TEEN_UNITS,
  الحادي: 1,
  الحاديه: 1,
  الواحده: 1,
  واحد: 1,
  واحده: 1,
};

const stripAl = (word) => (word.startsWith("ال") ? word.slice(2) : word);

/**
 * Parse an Arabic ordinal phrase ("التاسع", "الحادي والعشرون", "الثالث عشر").
 * Returns a number or null.
 */
function parseArabicOrdinal(phrase) {
  if (!phrase) return null;
  let s = toAsciiDigits(cleanText(phrase));
  s = s.replace(DIACRITICS, "");
  s = s.replace(/[\u0623\u0625\u0622\u0671]/g, "\u0627");
  s = s.replace(/\u0629/g, "\u0647");
  s = s.replace(/\u0649/g, "\u064A");
  s = s.replace(/[^\u0600-\u06FF\s]/g, " ").replace(/\s+/g, " ").trim();
  if (!s) return null;

  // "الحادي والعشرون" → 21
  const compound = s.match(/^(\S+)\s+و(\S+)$/);
  if (compound) {
    const unit =
      COMPOUND_UNITS[compound[1]] ?? COMPOUND_UNITS[stripAl(compound[1])] ?? null;
    const tens = ORD_TENS[compound[2]] ?? ORD_TENS[stripAl(compound[2])] ?? null;
    if (unit != null && tens != null) return tens + unit;
  }

  // "الثالث عشر" → 13
  const teen = s.match(/^(\S+)\s+عشر$/);
  if (teen) {
    const unit = TEEN_UNITS[teen[1]] ?? TEEN_UNITS[stripAl(teen[1])] ?? null;
    if (unit != null) return 10 + unit;
  }

  const single = ORD_UNITS[s] ?? ORD_UNITS[stripAl(s)] ?? null;
  if (single != null) return single;
  const tens = ORD_TENS[s] ?? ORD_TENS[stripAl(s)] ?? null;
  if (tens != null) return tens;
  return null;
}

// ── Structured parsing ───────────────────────────────────────────────────────

const ORDINAL_WORDS = {
  1: "الأول",
  2: "الثاني",
  3: "الثالث",
  4: "الرابع",
  5: "الخامس",
  6: "السادس",
  7: "السابع",
  8: "الثامن",
  9: "التاسع",
  10: "العاشر",
  11: "الحادي عشر",
  12: "الثاني عشر",
  13: "الثالث عشر",
  14: "الرابع عشر",
  15: "الخامس عشر",
  16: "السادس عشر",
  17: "السابع عشر",
  18: "الثامن عشر",
  19: "التاسع عشر",
};

/**
 * The Arabic ordinal these sites use for a season number. Numbers without a
 * common ordinal form fall back to digits, which the sites also understand.
 */
function arabicOrdinalWord(n) {
  const value = Number(n);
  if (!Number.isFinite(value) || value < 1) return null;
  return ORDINAL_WORDS[value] ?? String(Math.floor(value));
}

/**
 * Season number from a label or slug: "موسم 2", "الموسم التاسع",
 * "الموسم-الثالث-عشر", "season 3", "S02", and the shorthand several Arabic
 * sites use for a season ("لعبة الحبار ج2").
 */
function parseSeasonLabel(text) {
  if (!text) return null;
  const raw = toAsciiDigits(safeDecodeUri(String(text)));
  const norm = raw
    .replace(/[\u0623\u0625\u0622\u0671]/g, "\u0627")
    .replace(/\u0629/g, "\u0647")
    .replace(/\u0649/g, "\u064A")
    .replace(/[-_]+/g, " ");

  const numeric = norm.match(/(?:الموسم|موسم|season)\s*[-:_]*\s*(\d{1,3})/i);
  if (numeric) return Number(numeric[1]);

  const sCode = norm.match(/(?:^|[\s\-_])s\s*(\d{1,2})(?:$|[\s\-_])/i);
  if (sCode) return Number(sCode[1]);

  // "ج2" / "ج 3" — the letter must stand alone, so "الحج 2" is not a season.
  const jeem = norm.match(/(?:^|\s)ج\s*(\d{1,2})(?=$|\s)/);
  if (jeem) return Number(jeem[1]);

  const word = norm.match(
    /(?:الموسم|موسم|season)\s*[-:_]*\s*((?:ال)?[\u0600-\u06FF]+(?:\s+و[\u0600-\u06FF]+)?(?:\s+عشر)?)/i,
  );
  if (word) {
    const n = parseArabicOrdinal(word[1]);
    if (n != null) return n;
  }

  // Bare ordinal directly after a separator (slug form: "-الموسم-التاسع")
  const bare = norm.match(/الموسم[-_\s]+([\u0600-\u06FF]+(?:\s+و[\u0600-\u06FF]+)?)/);
  if (bare) {
    const n = parseArabicOrdinal(bare[1]);
    if (n != null) return n;
  }
  return null;
}

/**
 * Episode number from a label, anchor text or slug:
 * "الحلقة 31", "حلقة 10", "EP 8", "Ep#1", "-الحلقة-4", "E04",
 * "الحلقة الحادية والثلاثون".
 */
function parseEpisodeNumber(text) {
  if (!text) return null;
  const raw = toAsciiDigits(safeDecodeUri(String(text)));
  const norm = raw
    .replace(/[\u0623\u0625\u0622\u0671]/g, "\u0627")
    .replace(/\u0629/g, "\u0647")
    .replace(/\u0649/g, "\u064A")
    .replace(/[-_]+/g, " ");

  const arabic = norm.match(/(?:الحلقه|حلقه)\s*[-:_#]*\s*(\d{1,4})/);
  if (arabic) return Number(arabic[1]);

  const ep = norm.match(/\bep\s*#?\s*[-:_]*\s*(\d{1,4})\b/i);
  if (ep) return Number(ep[1]);

  const episode = norm.match(/\bepisode\s*#?\s*(\d{1,4})\b/i);
  if (episode) return Number(episode[1]);

  const eCode = norm.match(/(?:^|[\s\-_])e\s*(\d{1,3})(?:$|[\s\-_])/i);
  if (eCode) return Number(eCode[1]);

  const word = norm.match(
    /(?:الحلقه|حلقه)\s*[-:_#]*\s*((?:ال)?[\u0600-\u06FF]+(?:\s+و[\u0600-\u06FF]+)?(?:\s+عشر)?)/,
  );
  if (word) {
    const n = parseArabicOrdinal(word[1]);
    if (n != null) return n;
  }

  // Episode grids label their anchors with the bare number ("8"). A bare
  // four-digit 19xx/20xx value is a release year, never an episode number.
  const bare = norm.trim().match(/^(\d{1,4})$/);
  if (bare && Number(bare[1]) > 0 && !/^(?:19|20)\d{2}$/.test(bare[1])) {
    return Number(bare[1]);
  }
  return null;
}

/** Four digit release year, if present. */
function extractYear(text) {
  const m = toAsciiDigits(String(text ?? "")).match(/\b(19\d{2}|20\d{2})\b/);
  return m ? Number(m[1]) : null;
}

/**
 * Split a provider title into its parts.
 * The URL slug is consulted as well: per-episode providers put explicit
 * "الموسم-الثاني-الحلقة-4" markers in the link while the visible title may only
 * say "الحلقة 4".
 * @param {string} text
 * @param {string|null} [url]
 * @returns {{ base: string, raw: string, season: number|null, episode: number|null, year: number|null, isMovie: boolean|null }}
 */
function parseTitleParts(text, url = null) {
  const raw = cleanText(text);
  const urlText = url ? String(url) : "";
  const slugText = urlText ? slugToText(urlText) : "";
  const lastSegment = urlText
    ? slugToText(urlText.split(/[?#]/)[0].split("/").filter(Boolean).pop() || "")
    : "";
  const season = parseSeasonLabel(raw) ?? (slugText ? parseSeasonLabel(slugText) : null);
  const episode =
    parseEpisodeNumber(raw) ?? (slugText ? parseEpisodeNumber(slugText) : null);
  const base = normalizeArabicTitle(raw) || (lastSegment ? normalizeArabicTitle(lastSegment) : "");
  // A title that *is* a year ("1917") carries no release year of its own.
  const year = /^(?:19|20)\d{2}$/.test(base) ? null : extractYear(raw);
  const lowered = raw.toLowerCase();
  const isMovie = /(^|\s)فيلم(\s|$)/.test(raw) || /\bmovie\b/.test(lowered);
  const isSeries = /(^|\s)(مسلسل|انمي|انيميشن)(\s|$)/.test(raw);
  return {
    raw,
    // Some providers show only "الحلقة 4" as the title; the series name then
    // lives in the link itself.
    base,
    season,
    episode,
    year,
    isMovie: isMovie ? true : isSeries ? false : null,
  };
}

// ── Similarity ───────────────────────────────────────────────────────────────

function bigrams(text) {
  const out = [];
  for (let i = 0; i < text.length - 1; i++) out.push(text.slice(i, i + 2));
  return out;
}

/**
 * Sørensen–Dice coefficient over character bigrams of the normalised titles.
 * Robust for Arabic (no stemming needed) and returns 1 for identical titles.
 */
function diceScore(a, b) {
  const x = normalizeArabicTitle(a);
  const y = normalizeArabicTitle(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const A = bigrams(x);
  const B = bigrams(y);
  if (!A.length || !B.length) return 0;
  const counts = new Map();
  for (const g of A) counts.set(g, (counts.get(g) || 0) + 1);
  let overlap = 0;
  for (const g of B) {
    const c = counts.get(g) || 0;
    if (c > 0) {
      overlap++;
      counts.set(g, c - 1);
    }
  }
  return (2 * overlap) / (A.length + B.length);
}

// ── base64 (Wecima strips the leading "aHR0c" = "http") ──────────────────────

function decodeBase64(value) {
  if (typeof atob === "function") {
    try {
      return atob(value);
    } catch {
      return null;
    }
  }
  if (typeof Buffer !== "undefined") {
    try {
      return Buffer.from(value, "base64").toString("utf8");
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Decode a value that may be a plain URL or base64 of a URL.
 * Handles the Wecima quirk where the leading `aHR0c` ("http") is stripped,
 * which makes a naive decode fail with a padding error.
 * @returns {string|null} an absolute http(s) URL, or null
 */
function decodeMaybeBase64(value) {
  if (!value) return null;
  const raw = String(value).trim();
  if (/^https?:\/\//i.test(raw)) return raw;

  const variants = [raw];
  if (!/^aHR0c/i.test(raw)) variants.push(`aHR0c${raw}`);

  for (const variant of variants) {
    const normalized = variant.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
    const text = decodeBase64(padded);
    if (!text) continue;
    let candidate = text.trim();
    if (/^s:\/\//i.test(candidate)) candidate = `http${candidate}`;
    else if (/^:\/\//.test(candidate)) candidate = `http${candidate}`;
    if (/^https?:\/\/\S+$/i.test(candidate)) return candidate;
  }
  return null;
}

/** True when a stream URL looks truncated/broken (e.g. "https://vid6.0"). */
function isTruncatedStreamUrl(url) {
  if (!url) return true;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return true;
  }
  if (!/^https?:$/.test(parsed.protocol)) return true;
  const hasMediaExtension = /\.(mp4|m3u8|mkv|webm|ts|m4s)$/i.test(parsed.pathname);
  const hasPath = parsed.pathname.replace(/\/+/g, "").length > 0;
  return !hasMediaExtension && !hasPath;
}

module.exports = {
  decodeEntities,
  stripHtml,
  cleanText,
  toAsciiDigits,
  safeDecodeUri,
  slugToText,
  looksLikeUrl,
  normalizeArabicTitle,
  parseArabicOrdinal,
  arabicOrdinalWord,
  parseSeasonLabel,
  parseEpisodeNumber,
  extractYear,
  parseTitleParts,
  diceScore,
  decodeMaybeBase64,
  isTruncatedStreamUrl,
};
