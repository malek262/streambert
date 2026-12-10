// ── Subtitle archive + text decoding (main process) ─────────────────────────
// CommonJS on purpose: the main process cannot load .mjs from inside an asar.
//
// Two jobs, both pure:
//   • pick the right subtitle file out of a provider ZIP (a season pack holds
//     every episode, and the first entry is often a macOS resource fork)
//   • turn the bytes into text, because Arabic files are routinely
//     Windows-1256 and Korean files CP949, neither of which TextDecoder
//     auto-detects

const zlib = require("zlib");

const SUBTITLE_EXTS = new Set(["srt", "vtt", "ass", "ssa"]);
const ZIP_MAX_OUTPUT_BYTES = 10 * 1024 * 1024;

const FORMAT_RANK = { srt: 0, vtt: 1, ass: 2, ssa: 3 };

// ── ZIP ─────────────────────────────────────────────────────────────────────

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;

function extensionOf(name) {
  const match = String(name || "").match(/\.([a-z0-9]{2,5})$/i);
  return match ? match[1].toLowerCase() : "";
}

function isJunkEntry(name) {
  const value = String(name || "");
  if (!value || value.endsWith("/")) return true; // directory
  if (value.includes("__MACOSX/")) return true;
  const base = value.split("/").pop();
  if (base.startsWith("._")) return true; // AppleDouble resource fork
  return false;
}

/** Entries from the central directory (sizes there are always correct). */
function readCentralDirectory(buf) {
  const minEocd = 22;
  if (buf.length < minEocd) return null;
  const searchFrom = Math.max(0, buf.length - (0xffff + minEocd));
  let eocd = -1;
  for (let i = buf.length - minEocd; i >= searchFrom; i -= 1) {
    if (buf.readUInt32LE(i) === SIG_EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const count = buf.readUInt16LE(eocd + 10);
  let offset = buf.readUInt32LE(eocd + 16);
  const entries = [];
  for (let i = 0; i < count; i += 1) {
    if (offset + 46 > buf.length || buf.readUInt32LE(offset) !== SIG_CENTRAL)
      return entries.length ? entries : null;
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    entries.push({
      name: buf.slice(offset + 46, offset + 46 + nameLen).toString("utf8"),
      compression: buf.readUInt16LE(offset + 10),
      compressedSize: buf.readUInt32LE(offset + 20),
      uncompressedSize: buf.readUInt32LE(offset + 24),
      localOffset: buf.readUInt32LE(offset + 42),
    });
    offset += 46 + nameLen + extraLen + commentLen;
  }
  return entries.length ? entries : null;
}

/** Fallback: walk the local file headers (no central directory to read). */
function scanLocalHeaders(buf) {
  const entries = [];
  let offset = 0;
  while (offset + 30 <= buf.length && buf.readUInt32LE(offset) === SIG_LOCAL) {
    const nameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const compressedSize = buf.readUInt32LE(offset + 18);
    const name = buf
      .slice(offset + 30, offset + 30 + nameLen)
      .toString("utf8");
    const dataOffset = offset + 30 + nameLen + extraLen;
    entries.push({
      name,
      compression: buf.readUInt16LE(offset + 8),
      compressedSize,
      uncompressedSize: buf.readUInt32LE(offset + 22),
      localOffset: offset,
    });
    // A streamed entry (data descriptor) reports 0 here: stop, the sizes are
    // only in the central directory.
    if (!compressedSize) break;
    offset = dataOffset + compressedSize;
  }
  return entries;
}

function listZipEntries(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 30) return [];
  const central = readCentralDirectory(buf);
  if (central && central.every((entry) => entry.compressedSize > 0))
    return central;
  const local = scanLocalHeaders(buf);
  return local.length >= (central?.length || 0) ? local : central;
}

/** Inflate one entry. Returns null for anything that is not a plain deflate. */
function extractZipEntry(buf, entry) {
  if (!entry || !Buffer.isBuffer(buf)) return null;
  if (entry.uncompressedSize > ZIP_MAX_OUTPUT_BYTES) return null;
  const header = entry.localOffset;
  if (header + 30 > buf.length || buf.readUInt32LE(header) !== SIG_LOCAL)
    return null;
  const nameLen = buf.readUInt16LE(header + 26);
  const extraLen = buf.readUInt16LE(header + 28);
  const start = header + 30 + nameLen + extraLen;
  const end = start + entry.compressedSize;
  if (end > buf.length) return null;
  const data = buf.slice(start, end);
  if (entry.compression === 0) return data;
  if (entry.compression !== 8) return null;
  try {
    return zlib.inflateRawSync(data, {
      maxOutputLength: ZIP_MAX_OUTPUT_BYTES,
    });
  } catch {
    return null;
  }
}

// ── Episode markers in file names ────────────────────────────────────────────

/**
 * Every season/episode pair a file name mentions.
 * `season` is null when the name only carries an episode number.
 */
function episodeMarkers(name) {
  const text = String(name || "").toLowerCase();
  const marks = [];
  const push = (season, episode) => {
    if (Number.isFinite(episode)) marks.push({ season, episode });
  };
  for (const match of text.matchAll(/s(\d{1,2})[\s._-]*((?:e\d{1,3})+)/g)) {
    const season = Number(match[1]);
    for (const episode of match[2].matchAll(/e(\d{1,3})/g))
      push(season, Number(episode[1]));
  }
  for (const match of text.matchAll(/(\d{1,2})x(\d{1,3})/g))
    push(Number(match[1]), Number(match[2]));
  for (const match of text.matchAll(
    /(?:^|[^a-z0-9])e(?:p|pisode)?[\s._-]*(\d{1,3})(?![\d])/g,
  ))
    push(null, Number(match[1]));
  return marks;
}

/**
 * Pick the subtitle file that belongs to the requested episode.
 *
 * A file whose name names a different episode is never returned: serving the
 * wrong episode's subtitle is worse than serving none. A file with no episode
 * marker at all is accepted, but only when nothing matches.
 *
 * @param {Array<{name: string}>} entries
 * @param {{season?: number|null, episode?: number|null}} [target]
 * @returns {object|null}
 */
function selectSubtitleEntry(entries, target = {}) {
  const season = Number.isFinite(Number(target.season)) ? Number(target.season) : null;
  const episode = Number.isFinite(Number(target.episode))
    ? Number(target.episode)
    : null;

  const candidates = (Array.isArray(entries) ? entries : [])
    .filter((entry) => !isJunkEntry(entry.name))
    .filter((entry) => SUBTITLE_EXTS.has(extensionOf(entry.name)))
    .map((entry, index) => {
      const marks = episodeMarkers(entry.name);
      let rank = 2; // no marker at all
      if (episode !== null && marks.length) {
        const hit = marks.some(
          (mark) =>
            mark.episode === episode &&
            (season === null || mark.season === null || mark.season === season),
        );
        rank = hit ? 0 : 3; // 3 = names another episode: rejected
      }
      return {
        entry,
        index,
        rank,
        format: FORMAT_RANK[extensionOf(entry.name)] ?? 9,
      };
    })
    .filter((candidate) => candidate.rank < 3);

  if (!candidates.length) return null;
  candidates.sort(
    (a, b) => a.rank - b.rank || a.format - b.format || a.index - b.index,
  );
  return candidates[0].entry;
}

/**
 * First usable subtitle of a ZIP, for the requested episode when given.
 * @returns {{data: Buffer, name: string}|null}
 */
function extractSubtitleFromZip(buf, target = {}) {
  const entries = listZipEntries(buf);
  const entry = selectSubtitleEntry(entries, target);
  if (!entry) return null;
  const data = extractZipEntry(buf, entry);
  if (!data) return null;
  const name = String(entry.name).split("/").pop();
  return { data, name };
}

// ── Text decoding ────────────────────────────────────────────────────────────

const FALLBACK_BY_LANGUAGE = {
  ar: "windows-1256",
  fa: "windows-1256",
  ur: "windows-1256",
  ps: "windows-1256",
  he: "windows-1255",
  yi: "windows-1255",
  ko: "euc-kr",
  ru: "windows-1251",
  uk: "windows-1251",
  bg: "windows-1251",
  sr: "windows-1251",
  mk: "windows-1251",
  el: "windows-1253",
  tr: "windows-1254",
  th: "windows-874",
  zh: "gbk",
  ja: "shift_jis",
  pl: "windows-1250",
  cs: "windows-1250",
  hu: "windows-1250",
  hr: "windows-1250",
  ro: "windows-1250",
  vi: "windows-1258",
};

const DEFAULT_FALLBACK = "windows-1252";

function tryDecode(bytes, encoding) {
  try {
    const text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
    return { text, encoding };
  } catch {
    return null;
  }
}

/**
 * Decode subtitle bytes to text.
 * Order: declared encoding → BOM → strict UTF-8 → the language's legacy code
 * page → Windows-1252. Strict UTF-8 is what makes the legacy step safe: an
 * invalid sequence throws instead of silently producing mojibake.
 *
 * @param {Buffer|Uint8Array} bytes
 * @param {{language?: string, encoding?: string}} [hints]
 * @returns {{text: string, encoding: string}}
 */
function decodeSubtitleBytes(bytes, hints = {}) {
  const data = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || []);
  if (!data.length) return { text: "", encoding: "utf-8" };

  if (data.length >= 3 && data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf)
    return { text: data.slice(3).toString("utf8"), encoding: "utf-8" };
  if (data.length >= 2 && data[0] === 0xff && data[1] === 0xfe)
    return { text: data.slice(2).toString("utf16le"), encoding: "utf-16le" };
  if (data.length >= 2 && data[0] === 0xfe && data[1] === 0xff) {
    const swapped = Buffer.from(data.slice(2));
    swapped.swap16();
    return { text: swapped.toString("utf16le"), encoding: "utf-16be" };
  }

  const declared = String(hints.encoding || "").trim().toLowerCase();
  if (declared && declared !== "utf-8" && declared !== "utf8") {
    const result = tryDecode(data, declared);
    if (result) return result;
  }

  const utf8 = tryDecode(data, "utf-8");
  if (utf8) return utf8;

  // A file that is UTF-8 apart from a couple of broken bytes must not be
  // re-decoded as a legacy code page: that would mojibake every line.
  const lenient = new TextDecoder("utf-8").decode(data);
  const broken = (lenient.match(/\uFFFD/g) || []).length;
  if (broken / Math.max(1, lenient.length) < 0.005)
    return { text: lenient, encoding: "utf-8" };

  const language = String(hints.language || "")
    .toLowerCase()
    .split(/[-_]/)[0];
  const fallback = FALLBACK_BY_LANGUAGE[language] || DEFAULT_FALLBACK;
  const legacy =
    tryDecode(data, fallback) || tryDecode(data, DEFAULT_FALLBACK);
  if (legacy) return legacy;

  return { text: data.toString("latin1"), encoding: "latin1" };
}

module.exports = {
  SUBTITLE_EXTS,
  decodeSubtitleBytes,
  episodeMarkers,
  extractSubtitleFromZip,
  extensionOf,
  isJunkEntry,
  listZipEntries,
  selectSubtitleEntry,
};
