// ── Subtitle cue parsing ──────────────────────────────────────────────────────
// Pure module: no DOM, no network. Turns the text of an SRT, WebVTT or
// ASS/SSA file into a sorted cue list the player overlay can render.
//
// Every parser produces the same cue shape:
//   { start: seconds, end: seconds, text: string, top: boolean }
// `text` is plain text (line breaks kept as "\n"); every markup tag and
// override block is removed, so the renderer never has to trust the file.
// `top` is true for cues the file positions at the top of the frame (ASS
// \an7/\an8/\an9, WebVTT line:-1), so a bottom-positioned provider caption
// cannot collide with them.

const BOM_RE = /\uFEFF/g;
const LEADING_BOM_RE = /^\uFEFF/;

const HTML_ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  lrm: "",
  rlm: "",
};

function decodeEntities(text) {
  if (!text.includes("&")) return text;
  return text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, body) => {
    if (body[0] === "#") {
      const code =
        body[1] === "x" || body[1] === "X"
          ? parseInt(body.slice(2), 16)
          : parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return match;
      try {
        return String.fromCodePoint(code);
      } catch {
        return match;
      }
    }
    const key = body.toLowerCase();
    return Object.prototype.hasOwnProperty.call(HTML_ENTITIES, key)
      ? HTML_ENTITIES[key]
      : match;
  });
}

/** Remove markup: `<i>`, `<font …>`, `<v Speaker>`, ASS `{…}` override blocks. */
function stripMarkup(line) {
  return line.replace(/\{[^}]*\}/g, "").replace(/<[^>]*>/g, "");
}

function normalizeText(lines) {
  const joined = lines
    .map((line) => stripMarkup(line).replace(/\s+$/g, ""))
    .join("\n");
  return decodeEntities(joined.replace(BOM_RE, ""))
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Parse a timestamp into seconds.
 * Accepts `H:MM:SS,mmm`, `HH:MM:SS.mmm`, `MM:SS.mmm` and ASS `H:MM:SS.cc`.
 * @returns {number|null} null when the value is not a timestamp
 */
export function parseTimestamp(value) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text) return null;
  const match = text.match(
    /^(\d{1,3}):([0-5]?\d)(?::([0-5]?\d))?(?:[,.](\d{1,3}))?$/,
  );
  if (!match) return null;
  const [, a, b, c, fraction] = match;
  let hours;
  let minutes;
  let seconds;
  if (c === undefined) {
    // MM:SS(.mmm)
    hours = 0;
    minutes = Number(a);
    seconds = Number(b);
  } else {
    hours = Number(a);
    minutes = Number(b);
    seconds = Number(c);
  }
  if (minutes > 59 || seconds > 59) return null;
  // ASS uses centiseconds (2 digits); SRT/VTT use milliseconds (3 digits).
  const scale = fraction ? 10 ** (3 - fraction.length) : 1;
  const millis = fraction ? Number(fraction) * scale : 0;
  const total = hours * 3600 + minutes * 60 + seconds + millis / 1000;
  return Number.isFinite(total) ? total : null;
}

/** Detect the format of a subtitle file from its content. */
export function detectSubtitleFormat(text) {
  const body = String(text || "").replace(LEADING_BOM_RE, "");
  const head = body.slice(0, 4000);
  if (/^\s*WEBVTT/i.test(head)) return "vtt";
  if (/^\s*\[(Script Info|Events)\]/im.test(head) || /^\s*Dialogue:/m.test(head))
    return "ass";
  if (/\d{1,3}:\d{2}:\d{2}[,.]\d{1,3}\s*-->\s*\d{1,3}:\d{2}:\d{2}/.test(head))
    return "srt";
  if (/\d{1,2}:\d{2}[,.]\d{1,3}\s*-->\s*\d{1,2}:\d{2}/.test(head)) return "srt";
  if (/-->/.test(head)) return "vtt";
  return "srt";
}

const RANGE = /^(\S+)\s*-->\s*(\S+)(.*)$/;

function parseCueBlocks(text) {
  const lines = text.replace(LEADING_BOM_RE, "").split(/\r\n|\r|\n/);
  const cues = [];
  let current = null;
  let skipping = false; // inside a NOTE / STYLE / REGION block

  const flush = () => {
    if (!current) return;
    const body = normalizeText(current.lines);
    if (body) {
      cues.push({
        start: current.start,
        end: current.end,
        text: body,
        top: current.top,
      });
    }
    current = null;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].replace(BOM_RE, "");
    const trimmed = line.trim();

    if (!trimmed) {
      flush();
      skipping = false;
      continue;
    }
    if (skipping) continue;
    if (!current && /^(NOTE|STYLE|REGION)\b/i.test(trimmed)) {
      skipping = true;
      continue;
    }

    const match = trimmed.match(RANGE);
    if (match) {
      const start = parseTimestamp(match[1]);
      const end = parseTimestamp(match[2]);
      if (start === null || end === null) continue;
      flush();
      // WebVTT settings: a negative `line:` value means "top of the frame".
      const settings = match[3] || "";
      const lineSetting = settings.match(/line:(-?\d+(?:\.\d+)?)%?/i);
      const top = !!lineSetting && Number(lineSetting[1]) < 0;
      current = { start, end, lines: [], top };
      continue;
    }

    // SRT files without blank lines: a bare number followed by a range line is
    // the next cue's index, not text.
    if (current && /^\d+$/.test(trimmed)) {
      let next = i + 1;
      while (next < lines.length && !lines[next].trim()) next += 1;
      if (next < lines.length && RANGE.test(lines[next].trim())) {
        flush();
        continue;
      }
    }

    if (!current) continue;
    current.lines.push(line);
  }
  flush();
  return cues;
}

const DEFAULT_ASS_FIELDS = [
  "layer",
  "start",
  "end",
  "style",
  "name",
  "marginl",
  "marginr",
  "marginv",
  "effect",
  "text",
];

function parseAss(text) {
  const lines = text.replace(LEADING_BOM_RE, "").split(/\r\n|\r|\n/);
  const cues = [];
  let columns = null;
  let inEvents = false;

  for (const rawLine of lines) {
    const line = rawLine.replace(BOM_RE, "").trim();
    if (/^\[/.test(line)) {
      inEvents = /^\[events\]$/i.test(line);
      continue;
    }
    if (!inEvents) continue;

    if (/^format:/i.test(line)) {
      columns = line
        .slice(line.indexOf(":") + 1)
        .split(",")
        .map((name) => name.trim().toLowerCase());
      continue;
    }
    if (!/^dialogue:/i.test(line)) continue;

    const fields = columns?.length ? columns : DEFAULT_ASS_FIELDS;
    const textIndex = fields.indexOf("text");
    const headCount = textIndex === -1 ? fields.length - 1 : textIndex;
    const parts = line.slice(line.indexOf(":") + 1).split(",");
    const head = parts.slice(0, headCount);
    // The text field is last and may itself contain commas.
    const rawText = parts.slice(headCount).join(",");

    const startIndex = fields.indexOf("start");
    const endIndex = fields.indexOf("end");
    const start = parseTimestamp(
      head[startIndex === -1 ? 1 : startIndex] ?? "",
    );
    const end = parseTimestamp(head[endIndex === -1 ? 2 : endIndex] ?? "");
    if (start === null || end === null) continue;

    const top = /\\an[789]/i.test(rawText);
    const body = normalizeText([
      rawText.replace(/\\[Nn]/g, "\n").replace(/\\h/g, " "),
    ]);
    if (!body) continue;
    cues.push({ start, end, text: body, top });
  }
  return cues;
}

function sortCues(cues) {
  return cues
    .filter(
      (cue) =>
        Number.isFinite(cue.start) && Number.isFinite(cue.end) && cue.end > cue.start,
    )
    .sort((a, b) => a.start - b.start || a.end - b.end);
}

/**
 * Parse subtitle text into cues.
 * @param {string} text raw file content
 * @param {"srt"|"vtt"|"ass"} [format] defaults to auto-detection
 * @returns {{format: string, cues: Array<{start:number,end:number,text:string,top:boolean}>}}
 */
export function parseSubtitle(text, format) {
  const body = String(text ?? "");
  const kind = format || detectSubtitleFormat(body);
  const cues = kind === "ass" ? sortCues(parseAss(body)) : sortCues(parseCueBlocks(body));
  return { format: kind, cues };
}

/**
 * Cues active at `time` (seconds). Binary search for the upper bound, then a
 * short walk back over the cues that can still be open.
 */
export function cuesAt(cues, time) {
  if (!Array.isArray(cues) || cues.length === 0) return [];
  const t = Number(time);
  if (!Number.isFinite(t)) return [];

  let low = 0;
  let high = cues.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (cues[mid].start <= t) low = mid + 1;
    else high = mid;
  }
  const active = [];
  for (let i = low - 1; i >= 0 && i >= low - 64; i -= 1) {
    const cue = cues[i];
    if (cue.start <= t && cue.end > t) active.unshift(cue);
  }
  return active;
}

/** Shift every cue by `offset` seconds (negative = earlier), clamped at 0. */
export function shiftCues(cues, offset) {
  const delta = Number(offset);
  if (!Array.isArray(cues) || !Number.isFinite(delta) || delta === 0) {
    return Array.isArray(cues) ? cues : [];
  }
  return cues.map((cue) => ({
    ...cue,
    start: Math.max(0, cue.start + delta),
    end: Math.max(0, cue.end + delta),
  }));
}

/** Size of a cue list, used to tell a full subtitle from a stub. */
export function cueSummary(cues) {
  const list = Array.isArray(cues) ? cues : [];
  return {
    count: list.length,
    firstStart: list.length ? list[0].start : null,
    lastEnd: list.length ? list[list.length - 1].end : null,
  };
}
