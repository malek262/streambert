// ── Provider playback events ─────────────────────────────────────────────────
// Some embed players expose a documented postMessage API. We use fresh events
// when available and retain the existing main-process frame query as a fallback.
// This module is pure apart from the optional React hook in playerEvents.js so
// its validation/state transitions can be tested with node.

import { PLAYER_SOURCES } from "./playerSources.mjs";

// Derived from the source table so origins cannot drift apart.
const EVENT_ORIGINS = Object.freeze(
  Object.fromEntries(
    PLAYER_SOURCES.filter((s) => s.eventOrigin).map((s) => [s.id, s.eventOrigin]),
  ),
);

const isFiniteNumber = (value) =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

const normalizeEventName = (value) => {
  if (typeof value !== "string") return null;
  const event = value.toLowerCase();
  return [
    "play",
    "pause",
    "ended",
    "duration",
    "time",
    "timeupdate",
    "seek",
    "seeked",
    // Reported by BingeAPI for the first server and on every server switch.
    "serverchange",
  ].includes(event)
    ? event === "time" || event === "timeupdate"
      ? "timeupdate"
      : event === "seek"
        ? "seeked"
        : event
    : null;
};

/**
 * Convert a provider message into the small common event shape used by pages.
 * `event.origin` is checked before the provider-specific payload is accepted.
 */
export function normalizePlayerMessage(sourceId, message) {
  const expectedOrigin = EVENT_ORIGINS[sourceId];
  if (!expectedOrigin || message?.origin !== expectedOrigin) return null;

  const data = message.data;
  let event;
  let currentTime;
  let duration;

  let server;

  if (sourceId === "bingeapi") {
    if (data?.source !== "bingeapi_player") return null;
    event = normalizeEventName(data.event);
    if (!event) return null;
    if (event === "serverchange") {
      if (typeof data.info !== "string" || !data.info) return null;
      server = data.info;
    } else if (event === "duration" && isFiniteNumber(data.info)) {
      duration = data.info;
    } else if (
      (event === "timeupdate" || event === "seeked") &&
      isFiniteNumber(data.info)
    ) {
      currentTime = data.info;
    }
  } else {
    if (data?.type !== "PLAYER_EVENT" || !data.data) return null;
    event = normalizeEventName(data.data.event);
    if (!event) return null;
    if (isFiniteNumber(data.data.currentTime)) {
      currentTime = data.data.currentTime;
    }
    if (isFiniteNumber(data.data.duration)) duration = data.data.duration;
  }

  const normalized = { event };
  if (currentTime !== undefined) normalized.currentTime = currentTime;
  if (duration !== undefined) normalized.duration = duration;
  if (server !== undefined) normalized.server = server;
  return normalized;
}

export function createProgressState() {
  return {
    currentTime: null,
    duration: null,
    paused: true,
    lastEventAt: 0,
    lastSeekAt: 0,
    lastSeekTo: null,
    server: null,
  };
}

export function applyPlayerMessage(state, message, now = Date.now()) {
  if (!state || !message) return state;
  const next = state;
  const { event, currentTime, duration, server } = message;
  next.lastEventAt = now;
  if (duration !== undefined) next.duration = duration;
  if (currentTime !== undefined) next.currentTime = currentTime;
  if (server !== undefined) next.server = server;

  if (event === "play") next.paused = false;
  if (event === "pause" || event === "ended") next.paused = true;
  if (event === "seeked") {
    next.lastSeekAt = now;
    next.lastSeekTo = currentTime ?? null;
  }
  if (event === "timeupdate") next.paused = false;
  return next;
}

/**
 * Return the existing query-video-progress shape, or null when the event data
 * is paused, incomplete, or too old to represent current playback.
 */
export function readProgressState(state, now = Date.now(), maxAgeMs = 12000) {
  if (!state || state.paused) return null;
  if (now - state.lastEventAt > maxAgeMs) return null;
  if (!isFiniteNumber(state.currentTime) || !isFiniteNumber(state.duration)) {
    return null;
  }
  if (state.duration <= 0) return null;

  return {
    currentTime: state.currentTime,
    duration: state.duration,
    recentUserSeek: state.lastSeekAt > 0 && now - state.lastSeekAt < 6000,
    lastUserSeekTo: state.lastSeekTo,
  };
}

export { EVENT_ORIGINS };
