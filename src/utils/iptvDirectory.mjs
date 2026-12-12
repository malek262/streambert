// Playback observations are local, short-lived evidence, not a provider uptime check.
const TTL = { played: 24 * 60 * 60_000, failed: 10 * 60_000 };
const STATUS_ORDER = { played: 0, untested: 1, failed: 2 };

// A guide row must appear within this window after the embed is ready; a
// missing official player is then a failed attempt, not an endless spinner.
export const PLAYER_WAIT_MS = 20_000;
// Media that is supposed to be moving may pause for a while, but not forever.
export const STALL_MS = 30_000;
// A wrong name plate is usually a transient render; sustain it before failing.
export const IDENTITY_GRACE_MS = 4_000;

const CONTROL = /[\p{Cc}\p{Bidi_Control}]/gu;
const MARK = /[\u0300-\u036f]/g;
const PARSER_JUNK = /^like Gecko\).*?\bgroup-title="[^"]*",\s*/i;
const FLAGS = /\s*\[(?:geo-blocked|not 24\/7)\]/gi;

/**
 * Same naming as the catalog: strip control/bidi characters and the parser
 * malformation prefix, drop the availability flags, collapse whitespace.
 */
export function normalizeChannelName(value) {
  if (typeof value !== "string") return "";
  return value
    .slice(0, 400)
    .replace(CONTROL, " ")
    .replace(PARSER_JUNK, "")
    .replace(FLAGS, "")
    .trim()
    .replace(/\s+/g, " ");
}

export function channelNameKey(value) {
  return normalizeChannelName(value).normalize("NFKC").toLowerCase();
}

/**
 * "match" proves the displayed station, "mismatch" disproves it, and
 * "unknown" leaves identity honestly unverified instead of guessing.
 */
export function identifyChannel(expected, actual) {
  const actualKey = channelNameKey(actual);
  if (!actualKey) return "unknown";
  const expectedKey = channelNameKey(expected);
  if (!expectedKey) return "unknown";
  return actualKey === expectedKey ? "match" : "mismatch";
}

/** Stable translation id for a known category or group label. */
export function genreId(value) {
  if (typeof value !== "string") return "";
  return value
    .normalize("NFKD")
    .replace(MARK, "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

export function channelStatus(entry, now = Date.now()) {
  const lifetime =
    entry?.status === "played"
      ? TTL.played
      : entry?.status === "failed"
        ? TTL.failed
        : 0;
  const age = now - entry?.at;
  return age >= 0 && age < lifetime ? entry.status : "untested";
}

export function recordChannelResult(health, key, status, now = Date.now()) {
  const recent = Object.entries(health || {})
    .filter(([id, entry]) => id !== key && channelStatus(entry, now) !== "untested")
    .sort(([, a], [, b]) => b.at - a.at)
    .slice(0, 399);
  return Object.fromEntries([[key, { status, at: now }], ...recent]);
}

const searchable = (row) =>
  [row.displayName, row.name, ...(row.groups || [])]
    .filter((value) => typeof value === "string")
    .join(" ")
    .toLocaleLowerCase();

export function filterChannels(
  rows,
  {
    query = "",
    group = "",
    language = "",
    country = "",
    availability = "available",
    now = Date.now(),
  } = {},
  health = {},
) {
  const needle = query.trim().toLocaleLowerCase();
  return rows
    .map((row) => ({ row, status: channelStatus(health[row.key], now) }))
    .filter(({ row, status }) => {
      if (availability === "played" && status !== "played") return false;
      if (
        availability === "available" &&
        (status === "failed" || (row.geoBlocked && status !== "played"))
      )
        return false;
      if (group && !row.groups.includes(group)) return false;
      if (country && row.country !== country) return false;
      if (
        language === "unknown"
          ? row.languages.length
          : language && !row.languages.includes(language)
      )
        return false;
      return !needle || searchable(row).includes(needle);
    })
    .sort(
      (a, b) =>
        STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
        a.row.name.localeCompare(b.row.name, undefined, { numeric: true }),
    )
    .map(({ row }) => row);
}

// ── Favourites ───────────────────────────────────────────────────────────────
// A favourite keeps its own copy of the row, so the channel stays listed and
// playable even while another playlist is on screen.
const FAVORITE_FIELDS = [
  "key",
  "embed",
  "playlistId",
  "name",
  "displayName",
  "country",
  "logo",
  "quality",
];

export function isFavorite(list, key) {
  return Array.isArray(list) && list.some((entry) => entry?.key === key);
}

export function toggleFavorite(list, channel, sourceId = "") {
  const current = Array.isArray(list) ? list : [];
  if (!channel?.key) return current;
  if (isFavorite(current, channel.key)) {
    return current.filter((entry) => entry?.key !== channel.key);
  }
  const snapshot = { sourceId: String(sourceId || "") };
  for (const field of FAVORITE_FIELDS) {
    if (channel[field] !== undefined) snapshot[field] = channel[field];
  }
  snapshot.groups = Array.isArray(channel.groups) ? [...channel.groups] : [];
  snapshot.languages = Array.isArray(channel.languages)
    ? [...channel.languages]
    : [];
  snapshot.geoBlocked = !!channel.geoBlocked;
  snapshot.limitedHours = !!channel.limitedHours;
  return [snapshot, ...current].slice(0, 500);
}

// Live video may have an infinite duration. Check two consecutive advances
// without seeking, rather than trusting dom-ready, metadata or a clock value.
export function observePlayback(previous, sample) {
  if (
    !Number.isFinite(sample?.time) ||
    sample.paused ||
    sample.seeking ||
    !(sample.ready >= 2)
  )
    return nullObservation();
  const delta = Number.isFinite(previous?.time) ? sample.time - previous.time : 0;
  const advances = delta >= 0.1 && delta <= 4 ? (previous.advances || 0) + 1 : 0;
  return { time: sample.time, advances, confirmed: advances >= 2 };
}

function nullObservation() {
  return { time: null, advances: 0, confirmed: false };
}

export function createPlaybackSession(expectedName = "") {
  return {
    expectedName,
    missingSince: null,
    mismatchSince: null,
    lastMovement: 0,
    observation: nullObservation(),
    confirmed: false,
    identity: "unknown",
  };
}

/**
 * One polling step over the official player's public DOM state. Returns the
 * next session plus the phase to show and an optional terminal outcome.
 * A missing player is bounded; a paused but ready player waits for the user;
 * a player displaying another station never counts as proof for this one.
 */
export function stepPlayback(session, sample, now = Date.now()) {
  const next = { ...session };
  const failed = { session: next, phase: "failed", outcome: "failed" };

  if (sample?.failed) return failed;
  if (!sample || !sample.player) {
    if (next.missingSince == null) next.missingSince = now;
    next.lastMovement = 0;
    next.observation = nullObservation();
    if (now - next.missingSince >= PLAYER_WAIT_MS) return failed;
    return {
      session: next,
      phase: next.confirmed ? "paused" : "opening",
      outcome: null,
    };
  }

  next.missingSince = null;

  const identity = identifyChannel(next.expectedName, sample.name);
  if (identity === "mismatch") {
    if (next.mismatchSince == null) next.mismatchSince = now;
    if (now - next.mismatchSince >= IDENTITY_GRACE_MS) return failed;
  } else {
    next.mismatchSince = null;
    if (identity === "match") next.identity = "match";
  }

  next.observation = observePlayback(next.observation, sample);
  let outcome = null;
  if (identity !== "mismatch" && next.observation.confirmed && !next.confirmed) {
    next.confirmed = true;
    outcome = "played";
  }

  if (!sample.starting) {
    next.lastMovement = 0;
    return { session: next, phase: next.confirmed ? "paused" : "ready", outcome };
  }

  if (!next.lastMovement || next.observation.advances) next.lastMovement = now;
  if (now - next.lastMovement >= STALL_MS) return failed;
  return { session: next, phase: next.confirmed ? "live" : "connecting", outcome };
}
