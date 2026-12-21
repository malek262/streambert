// Guest frames: the Android TV replacement for Electron's <webview>.
//
// A guest is a cross-origin <iframe> inside the shell WebView. The native
// host injects tv/guest-agent.js into every frame at document start, so the
// shell can read the provider's <video>, seek it and switch its captions -
// including inside the nested cross-origin frames the providers use - without
// the frame ever getting access to app state.

import { onNativeEvent } from "./bridge.js";

const MARK = "__streambert";
const sessions = new Map();
const waiters = new Map();
let nextId = 1;
let nextRid = 1;
let lastActive = null;

function dispatch(session, type, payload) {
  const set = session.listeners.get(type);
  if (!set) return;
  for (const fn of [...set]) {
    try {
      fn(payload);
    } catch {
      /* a guest listener must not break the bridge */
    }
  }
}

function sessionForSource(source) {
  for (const session of sessions.values()) {
    if (session.frame?.contentWindow && session.frame.contentWindow === source) return session;
  }
  // Nested frames cannot be reached from the parent, so anything that arrives
  // while a guest is mounted belongs to it.
  return lastActive;
}

function handleMessage(event) {
  const msg = event.data;
  if (!msg || typeof msg !== "object" || msg[MARK] !== 1) return;
  const session = sessionForSource(event.source);
  if (!session) return;
  switch (msg.kind) {
    case "state":
      session.state = msg.data || null;
      break;
    case "reply": {
      const waiter = waiters.get(msg.data?.rid);
      if (!waiter) break;
      waiters.delete(msg.data.rid);
      clearTimeout(waiter.timer);
      waiter.resolve(msg.data);
      break;
    }
    case "dom-ready":
      dispatch(session, "dom-ready", { url: session.url });
      break;
    case "load":
      dispatch(session, "did-finish-load", { isMainFrame: true, validatedURL: session.url });
      break;
    case "console":
      dispatch(session, "console-message", msg.data);
      break;
    case "fullscreen":
      dispatch(session, msg.data?.enter ? "enter-fullscreen" : "leave-fullscreen", msg.data);
      break;
    default:
      break;
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("message", handleMessage);
  // A frame that never produced a document is only visible to the WebView
  // client, which reports it as a guest error.
  onNativeEvent("guest.error", (data) => {
    const session = lastActive;
    if (!session) return;
    dispatch(session, "did-fail-load", {
      isMainFrame: data?.isMainFrame !== false,
      errorCode: data?.errorCode ?? -1,
      errorDescription: data?.errorDescription || "ERR_FAILED",
      validatedURL: data?.url || session.url,
    });
  });
}

function post(session, payload) {
  const target = session.frame?.contentWindow;
  if (!target) return false;
  try {
    target.postMessage({ [MARK]: 1, ...payload }, "*");
    return true;
  } catch {
    return false;
  }
}

function request(session, cmd, extra = {}, timeoutMs = 1200) {
  if (!session) return Promise.resolve(null);
  const rid = `g-${nextRid++}`;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      waiters.delete(rid);
      resolve(null);
    }, timeoutMs);
    waiters.set(rid, { resolve, timer });
    if (!post(session, { cmd, rid, ...extra })) {
      waiters.delete(rid);
      clearTimeout(timer);
      resolve(null);
    }
  });
}

export function registerGuest(frame) {
  const id = nextId++;
  const session = { id, frame, url: "", state: null, listeners: new Map() };
  sessions.set(id, session);
  lastActive = session;
  if (frame) frame.__streambertSession = session;
  return session;
}

export function unregisterGuest(id) {
  const session = sessions.get(id);
  if (!session) return;
  sessions.delete(id);
  if (lastActive === session) lastActive = null;
}

export function getSession(id) {
  return sessions.get(id) || lastActive;
}

export function addGuestListener(id, type, fn) {
  const session = sessions.get(id);
  if (!session) return () => {};
  let set = session.listeners.get(type);
  if (!set) {
    set = new Set();
    session.listeners.set(type, set);
  }
  set.add(fn);
  return () => set.delete(fn);
}

export function removeGuestListener(id, type, fn) {
  sessions.get(id)?.listeners.get(type)?.delete(fn);
}

/** Mirrors <webview>.executeJavaScript: runs in the guest's top frame only. */
export async function executeInGuest(id, code) {
  const session = sessions.get(id) || lastActive;
  const reply = await request(session, "exec", { code: String(code) }, 2500);
  return reply?.result ?? null;
}

function bestVideo(session, { requirePlaying = false } = {}) {
  const videos = session?.state?.videos || [];
  let best = null;
  for (const video of videos) {
    if (!(video.duration > 0) || video.duration === Infinity) continue;
    if (requirePlaying && video.paused) continue;
    if (!best || video.duration > best.duration) best = video;
  }
  return best;
}

/** Desktop contract: null unless a video with a real duration is playing. */
export async function queryProgress(id) {
  const session = sessions.get(id) || lastActive;
  if (!session) return null;
  await request(session, "state", {}, 900);
  const video = bestVideo(session, { requirePlaying: true });
  if (!video) return null;
  return {
    currentTime: video.currentTime,
    duration: video.duration,
    recentUserSeek: !!video.recentUserSeek,
    lastUserSeekTo: video.lastUserSeekTo ?? null,
  };
}

export async function readTime(id) {
  const session = sessions.get(id) || lastActive;
  if (!session) return null;
  await request(session, "state", {}, 900);
  const video = bestVideo(session);
  if (!video) return null;
  return {
    ok: true,
    currentTime: video.currentTime,
    duration: video.duration,
    paused: video.paused,
    playbackRate: video.playbackRate > 0 ? video.playbackRate : 1,
  };
}

export async function seek(id, { seconds, relative = false } = {}) {
  const session = sessions.get(id) || lastActive;
  if (!session) return false;
  return post(session, { cmd: "seek", seconds: Number(seconds) || 0, relative: !!relative });
}

export async function listCaptions(id) {
  const session = sessions.get(id) || lastActive;
  if (!session) return { tracks: [] };
  const reply = await request(session, "state", {}, 1200);
  const tracks = reply?.tracks || session.state?.tracks || [];
  return { tracks };
}

export function setCaptions(id, enabled) {
  const session = sessions.get(id) || lastActive;
  if (!session) return false;
  return post(session, { cmd: "captions.set", enabled: !!enabled });
}

export function selectCaption(id, key) {
  const session = sessions.get(id) || lastActive;
  if (!session) return false;
  return post(session, { cmd: "captions.select", key: String(key || "") });
}

const MEDIA_COMMANDS = {
  MediaPlayPause: "toggle",
  MediaPlay: "play",
  MediaPause: "pause",
  MediaStop: "pause",
  MediaTrackNext: "next",
  MediaTrackPrevious: "previous",
  MediaFastForward: "forward",
  MediaRewind: "rewind",
};

/** Media keys from the remote reach the provider's own <video>. */
export function command(id, key) {
  const session = sessions.get(id) || lastActive;
  const cmd = MEDIA_COMMANDS[key];
  if (!session || !cmd) return false;
  return post(session, { cmd: "media", action: cmd });
}
