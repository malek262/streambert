// ── Was this subtitle made for the file that is playing? ────────────────────
// Subtitle services match by title and episode, never by release, and two
// releases of one title are not on the same timeline: a BluRay and a WEB-DL can
// differ by the length of the intro, a studio logo or the frame rate. That is
// what "out of sync by ten seconds" usually is.
//
// This module reads the release words out of a name (the source it was ripped
// from, its resolution, whether it is a different cut) and compares the
// subtitle's own release names with the label of the file on screen. Pure
// module: no DOM, no network.

const SOURCE_RULES = [
  ["remux", /\bremux\b/i],
  ["bluray", /\b(?:blu[\s._-]?ray|bd(?:rip)?|brrip)\b/i],
  ["webdl", /\bweb[\s._-]?dl\b/i],
  ["webrip", /\bweb[\s._-]?rip\b/i],
  ["hdrip", /\bhdrip\b/i],
  ["hdtv", /\b(?:hdtv|pdtv)\b/i],
  ["dvd", /\b(?:dvd(?:rip|scr|r)?|ntsc|pal)\b/i],
  ["cam", /\b(?:camrip|hdcam|telesync|hdts)\b/i],
];

// Rips of the same family share a timeline; across families they do not.
const FAMILY = {
  remux: "disc",
  bluray: "disc",
  webdl: "web",
  webrip: "web",
  hdrip: "web",
  hdtv: "tv",
  dvd: "dvd",
  cam: "cam",
};

const CUT_RULES = [
  ["extended", /\bextended\b/i],
  ["unrated", /\bunrated\b/i],
  ["uncut", /\buncut\b/i],
  ["directors", /\bdirector'?s?[\s._-]?cut\b/i],
  ["imax", /\bimax\b/i],
  ["theatrical", /\btheatrical\b/i],
  ["final", /\bfinal[\s._-]?cut\b/i],
  ["remastered", /\bremaster(?:ed)?\b/i],
];

const HDR = /\b(?:hdr10?|dolby[\s._-]?vision|dv)\b/i;

/** What a release name says about the file it names. */
export function releaseProfile(value) {
  const text = String(value ?? "");
  let source = null;
  for (const [name, pattern] of SOURCE_RULES) {
    if (pattern.test(text)) {
      source = name;
      break;
    }
  }

  let resolution = null;
  const explicit = text.match(/(\d{3,4})\s*p(?![a-z0-9])/i);
  if (explicit) {
    const height = Number(explicit[1]);
    if (height >= 240 && height <= 4320) resolution = height;
  } else if (/\b(?:4k|uhd)\b/i.test(text)) {
    resolution = 2160;
  }

  return {
    source,
    family: source ? FAMILY[source] : null,
    resolution,
    cuts: CUT_RULES.filter(([, pattern]) => pattern.test(text)).map(([name]) => name),
    hdr: HDR.test(text),
  };
}

const rowNames = (row) =>
  [
    row?.release,
    row?.file_name,
    ...(Array.isArray(row?.releases) ? row.releases : []),
  ]
    .filter((value) => typeof value === "string" && value)
    .join(" ");

/**
 * Compare one subtitle row with the file that is playing.
 * @param {object} row normalized provider row
 * @param {string} playing label of the file on screen (may be empty)
 * @returns {{score: number, verdict: "exact"|"close"|"conflict"|"unknown"}}
 *   `score` is added to the row's ranking score; `verdict` is what the list
 *   shows so the viewer knows why a row is first.
 */
export function matchRelease(row, playing) {
  const label = typeof playing === "string" ? playing : "";
  if (!label.trim()) return { score: 0, verdict: "unknown" };

  const want = releaseProfile(label);
  const got = releaseProfile(rowNames(row));
  let score = 0;
  let mismatch = false;

  if (want.source && got.source) {
    if (want.source === got.source) score += 45;
    else if (want.family === got.family) score += 25;
    else {
      score -= 40;
      mismatch = true;
    }
  }

  if (want.resolution && got.resolution) {
    score += want.resolution === got.resolution ? 12 : -12;
  }

  // A different cut is the one difference that moves every line.
  if (want.cuts.length || got.cuts.length) {
    const same =
      want.cuts.length === got.cuts.length &&
      want.cuts.every((cut) => got.cuts.includes(cut));
    if (same) score += 20;
    else {
      score -= 40;
      mismatch = true;
    }
  }

  if (want.hdr && !got.hdr) score -= 4;

  const verdict = mismatch
    ? "conflict"
    : score >= 45
      ? "exact"
      : score > 0
        ? "close"
        : score < 0
          ? "conflict"
          : "unknown";
  return { score, verdict };
}
