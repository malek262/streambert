// ── Unified watch-event store ────────────────────────────────────────────────
// Every way a title can end up "watched" writes exactly one event here:
//   played  – the user pressed play (history row, not watched yet)
//   marked  – the user marked it watched from a card, menu or detail page
//   auto    – playback reached the end and the app marked it
//
// History, the watched flag map and the watched metadata records are all
// *derived* from this list, so the Library's Watched and History tabs can no
// longer disagree (the old code kept three independent stores).
//
// Pure module (no React, no DOM, no storage) so `node --test` can import it.

import { mediaKeyOf, progressKeyOf } from "./historyGroup.mjs";

export const EVENT_SOURCE = {
  PLAYED: "played",
  MARKED: "marked",
  AUTO: "auto",
};

/** Progress/watched key of an event (`movie_12`, `tv_45_s1e2`). */
export function eventKey(event) {
  if (!event) return "";
  if (typeof event.key === "string" && event.key) return event.key;
  return progressKeyOf(event);
}

const num = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

const text = (value) => (typeof value === "string" && value ? value : null);

function normalizeGenres(genres) {
  if (!Array.isArray(genres)) return [];
  const out = [];
  const seen = new Set();
  for (const genre of genres) {
    const id = typeof genre === "number" ? genre : genre?.id;
    if (!Number.isFinite(Number(id)) || seen.has(Number(id))) continue;
    seen.add(Number(id));
    out.push({ id: Number(id), name: text(genre?.name) });
  }
  return out;
}

/**
 * Build a normalized event from anything shaped like a TMDB item, a history
 * row or a watched record.
 *
 * @param {object} item    item with id + (media_type | first_air_date)
 * @param {object} [opts]  { source, at, watched, history }
 * @returns {object|null}  null when the item has no usable id
 */
export function makeWatchEvent(item, opts = {}) {
  if (!item || item.id == null) return null;
  const mediaType =
    item.media_type === "tv"
      ? "tv"
      : item.media_type === "movie"
        ? "movie"
        : item.first_air_date
          ? "tv"
          : "movie";
  const season = item.season != null ? num(item.season) : null;
  const episode = item.episode != null ? num(item.episode) : null;
  const source = opts.source || EVENT_SOURCE.PLAYED;
  const event = {
    id: Number(item.id),
    media_type: mediaType === "tv" ? "tv" : "movie",
    title: text(item.title) || text(item.name) || "",
    poster_path: text(item.poster_path),
    backdrop_path: text(item.backdrop_path),
    year:
      text(item.year) ||
      String(item.release_date || item.first_air_date || "").slice(0, 4) ||
      null,
    vote_average: num(item.vote_average),
    genres: normalizeGenres(item.genres?.length ? item.genres : item.genre_ids),
    season: mediaType === "tv" ? season : null,
    episode: mediaType === "tv" ? episode : null,
    episodeName: text(item.episodeName),
    at: Number.isFinite(Number(opts.at)) ? Number(opts.at) : Date.now(),
    source,
    watched: opts.watched ?? (source !== EVENT_SOURCE.PLAYED),
    history: opts.history !== false,
  };
  event.key = progressKeyOf(event);
  return event;
}

/**
 * Insert or update an event. Events are unique per key; a newer event for the
 * same key wins, but metadata that the newer one lacks is kept from the older
 * one, and `watched` never regresses unless `opts.watched === false` is passed
 * explicitly.
 */
export function upsertWatchEvent(events, event, opts = {}) {
  if (!event || !event.key) return events || [];
  const list = Array.isArray(events) ? events : [];
  const index = list.findIndex((existing) => eventKey(existing) === event.key);
  if (index === -1) return [event, ...list];

  const previous = list[index];
  const merged = {
    ...previous,
    ...event,
    title: event.title || previous.title || "",
    poster_path: event.poster_path || previous.poster_path || null,
    backdrop_path: event.backdrop_path || previous.backdrop_path || null,
    year: event.year || previous.year || null,
    vote_average: event.vote_average ?? previous.vote_average ?? null,
    genres: event.genres?.length ? event.genres : previous.genres || [],
    episodeName: event.episodeName || previous.episodeName || null,
    at: Math.max(Number(previous.at) || 0, Number(event.at) || 0),
    watched:
      opts.watched === false
        ? false
        : Boolean(event.watched || previous.watched),
    history: event.history !== false || previous.history !== false,
  };
  const next = [...list];
  next[index] = merged;
  return next;
}

/** Remove every event with the given key. */
export function removeWatchEvent(events, key) {
  const list = Array.isArray(events) ? events : [];
  if (!key) return list;
  const next = list.filter((event) => eventKey(event) !== key);
  return next.length === list.length ? list : next;
}

/** Remove every event of a title (all seasons and episodes). */
export function removeWatchEventsForTitle(events, mediaKey) {
  const list = Array.isArray(events) ? events : [];
  if (!mediaKey) return list;
  const next = list.filter((event) => mediaKeyOf(event) !== mediaKey);
  return next.length === list.length ? list : next;
}

/** Flip the watched flag of one key without touching its history row. */
export function setWatchedFlag(events, key, watched, patch = null) {
  const list = Array.isArray(events) ? events : [];
  const index = list.findIndex((event) => eventKey(event) === key);
  if (index === -1) {
    if (!watched || !patch) return list;
    const created = makeWatchEvent(patch, {
      source: EVENT_SOURCE.MARKED,
      watched: true,
    });
    return created ? [created, ...list] : list;
  }
  const next = [...list];
  next[index] = { ...next[index], watched: Boolean(watched) };
  return next;
}

/** History rows, newest first – the shape `groupHistory` and the Library expect. */
export function eventsToHistory(events) {
  return (Array.isArray(events) ? events : [])
    .filter((event) => event && event.history !== false && event.id != null)
    .map((event) => ({
      id: event.id,
      title: event.title || "",
      poster_path: event.poster_path || null,
      backdrop_path: event.backdrop_path || null,
      media_type: event.media_type === "tv" ? "tv" : "movie",
      watchedAt: Number(event.at) || 0,
      season: event.season ?? null,
      episode: event.episode ?? null,
      episodeName: event.episodeName || null,
      genres: Array.isArray(event.genres) ? event.genres : [],
      vote_average: event.vote_average ?? null,
      year: event.year || null,
      source: event.source || EVENT_SOURCE.PLAYED,
    }))
    .sort((a, b) => (b.watchedAt || 0) - (a.watchedAt || 0));
}

/** `key → true` for every watched event. */
export function eventsToWatched(events) {
  const out = {};
  for (const event of Array.isArray(events) ? events : []) {
    if (event?.watched) out[eventKey(event)] = true;
  }
  return out;
}

/** `key → record` for every watched event (metadata for the Library). */
export function eventsToWatchedItems(events) {
  const out = {};
  for (const event of Array.isArray(events) ? events : []) {
    if (!event?.watched) continue;
    // A record with no title is a bare key (marked before the app stored
    // metadata). Emitting it would make the Library show "Untitled" forever
    // instead of resolving the title from TMDB.
    if (!event.title) continue;
    out[eventKey(event)] = {
      genres: event.genres || [],
      id: event.id,
      media_type: event.media_type === "tv" ? "tv" : "movie",
      title: event.title || "",
      poster_path: event.poster_path || null,
      backdrop_path: event.backdrop_path || null,
      season: event.season ?? null,
      episode: event.episode ?? null,
      episodeName: event.episodeName || null,
      year: event.year || null,
      vote_average: event.vote_average ?? null,
      watchedAt: Number(event.at) || 0,
    };
  }
  return out;
}

/** Title keys (`movie_12`, `tv_45`) of every event – used to filter rows. */
export function eventTitleKeys(events) {
  const out = new Set();
  for (const event of Array.isArray(events) ? events : []) {
    const key = mediaKeyOf(event);
    if (key) out.add(key);
  }
  return out;
}

/**
 * Build the event list from the three legacy stores. Marks that only exist as
 * a bare flag become `marked` events with whatever metadata the history or the
 * watched records can supply; a row that exists in both keeps the history
 * timestamp and gains `watched: true`.
 */
export function migrateLegacyState({ history = [], watched = {}, watchedItems = {} } = {}) {
  let events = [];
  for (const row of Array.isArray(history) ? history : []) {
    const event = makeWatchEvent(row, {
      source: EVENT_SOURCE.PLAYED,
      at: row.watchedAt,
      watched: false,
    });
    if (event) events = upsertWatchEvent(events, event);
  }
  for (const [key, flagged] of Object.entries(watched || {})) {
    if (!flagged) continue;
    const parsed = parseKey(key);
    if (!parsed) continue;
    const record = watchedItems?.[key] || null;
    const existing = events.find((event) => eventKey(event) === key);
    const base = record
      ? { ...record, media_type: parsed.media_type, id: parsed.id, season: parsed.season, episode: parsed.episode }
      : { ...parsed, id: parsed.id };
    const event = makeWatchEvent(base, {
      source: EVENT_SOURCE.MARKED,
      at: Number(record?.watchedAt) || Number(existing?.at) || Date.now(),
      watched: true,
      history: Boolean(existing) || Boolean(record),
    });
    if (event) events = upsertWatchEvent(events, event);
  }
  return events;
}

const KEY_PATTERN = /^(movie|tv)_(\d+)(?:_s(\d+)e(\d+))?$/;

function parseKey(key) {
  const match = KEY_PATTERN.exec(String(key || ""));
  if (!match) return null;
  return {
    media_type: match[1],
    id: Number(match[2]),
    season: match[3] ? Number(match[3]) : null,
    episode: match[4] ? Number(match[4]) : null,
  };
}

export const DEFAULT_PRUNE = {
  maxEvents: 4000,
  maxAgeDays: 730,
};

/**
 * Bound the store without losing titles: events older than `maxAgeDays` are
 * dropped first, then the oldest events beyond `maxEvents` – but the most
 * recent event of every title always survives, so a title never disappears
 * from the library just because its episodes were pruned.
 */
export function pruneEvents(events, options = {}) {
  const { maxEvents, maxAgeDays, now = Date.now() } = { ...DEFAULT_PRUNE, ...options };
  const list = (Array.isArray(events) ? events : []).filter(
    (event) => event && event.id != null,
  );
  if (!list.length) return list;

  const cutoff = now - maxAgeDays * 24 * 60 * 60 * 1000;
  const newestByTitle = new Map();
  for (const event of list) {
    const key = mediaKeyOf(event);
    const at = Number(event.at) || 0;
    if (!newestByTitle.has(key) || at > newestByTitle.get(key)) {
      newestByTitle.set(key, at);
    }
  }

  const kept = list.filter((event) => {
    const at = Number(event.at) || 0;
    if (at >= cutoff) return true;
    return at === newestByTitle.get(mediaKeyOf(event));
  });

  if (kept.length <= maxEvents) return kept;

  const sorted = [...kept].sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0));
  const over = sorted.slice(maxEvents);
  const survivors = new Set(sorted.slice(0, maxEvents));
  for (const event of over) {
    const at = Number(event.at) || 0;
    if (at === newestByTitle.get(mediaKeyOf(event))) survivors.add(event);
  }
  return sorted.filter((event) => survivors.has(event));
}
