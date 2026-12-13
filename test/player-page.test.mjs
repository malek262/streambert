import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { buildPlayerPage } from "../src/ipc/playerPage.js";

const options = { token: "test-token", nonce: "test-nonce" };
const mp4 = "https://cdn.example/video-1080.mp4?sig=a&part=2";
const hlsUrl = "https://cdn.example/master.m3u8";
const entities = { amp: "&", quot: '"', lt: "<", gt: ">", apos: "'", 39: "'" };

function decode(value) {
  return value.replace(
    /&(amp|quot|lt|gt|apos|#39);/g,
    (_, entity) => entities[entity.replace("#", "")],
  );
}

function attributes(tag) {
  return Object.fromEntries(
    Array.from(tag.matchAll(/([\w:-]+)(?:\s*=\s*"([^"]*)")?/g), ([, name, value]) => [
      name,
      decode(value ?? ""),
    ]),
  );
}

function assertProxy(path, target) {
  const parsed = new URL(path, "http://127.0.0.1");
  assert.equal(parsed.origin, "http://127.0.0.1");
  assert.equal(parsed.pathname, "/proxy");
  assert.equal(parsed.searchParams.get("t"), options.token);
  assert.equal(parsed.searchParams.get("url"), target);
  assert.doesNotMatch(path, /\.m3u8/i, "proxy URLs must bypass the HLS interceptor");
}

// Model only the page's media events and DOM reads/writes. The generated
// inline script runs unchanged; no hls.js bundle, media requests or real timers.
class Target {
  listeners = new Map();

  addEventListener(type, handler, { once } = {}) {
    const handlers = this.listeners.get(type) ?? new Map();
    handlers.set(handler, once);
    this.listeners.set(type, handlers);
  }

  removeEventListener(type, handler) {
    this.listeners.get(type)?.delete(handler);
  }

  emit(type, fields = {}) {
    const event = { type, target: this, ...fields, defaultPrevented: false };
    event.preventDefault = () => {
      event.defaultPrevented = true;
    };
    const handlers = this.listeners.get(type);
    for (const [handler, once] of [...(handlers ?? [])]) {
      if (!handlers.has(handler)) continue;
      if (once) this.removeEventListener(type, handler);
      handler.call(this, event);
    }
    return event;
  }
}

class Element extends Target {
  children = [];
  style = {
    setProperty(name, value) {
      this[name] = value;
    },
  };

  constructor(tagName, attrs = {}, text = "") {
    super();
    this.tagName = tagName.toUpperCase();
    this.attrs = attrs;
    this.hidden = "hidden" in attrs;
    this.className = attrs.class ?? "";
    this.textContent = text;
  }

  get classList() {
    const classes = new Set(this.className.split(/\s+/).filter(Boolean));
    const toggle = (name, on = !classes.has(name)) => {
      if (on) classes.add(name);
      else classes.delete(name);
      this.className = [...classes].join(" ");
    };
    return {
      add: (name) => toggle(name, true),
      remove: (name) => toggle(name, false),
      contains: (name) => classes.has(name),
      toggle,
    };
  }

  setAttribute(name, value) {
    this.attrs[name] = String(value);
  }
  getAttribute(name) {
    return this.attrs[name] ?? null;
  }
  appendChild(child) {
    this.children.push(child);
    return child;
  }
  contains(child) {
    return child === this || this.children.some((node) => node.contains(child));
  }

  set innerHTML(value) {
    assert.equal(value, "", "dynamic labels must be inserted as text, not HTML");
    this.children.length = 0;
  }
}

const mediaState = {
  HAVE_NOTHING: 0,
  HAVE_METADATA: 1,
  HAVE_CURRENT_DATA: 2,
  HAVE_FUTURE_DATA: 3,
  HAVE_ENOUGH_DATA: 4,
};

function openPlayer(config, Hls) {
  const html = buildPlayerPage({ url: mp4, kind: "mp4", ...config }, options);
  const elements = new Map();
  const markup = html.slice(0, html.indexOf("<script"));
  for (const [, tag, attrs, text] of markup.matchAll(/<(\w+)\b([^>]*)>([^<]*)/g)) {
    const props = attributes(attrs);
    if (props.id) elements.set(props.id, new Element(tag, props, decode(text.trim())));
  }
  const get = (id) => {
    assert.ok(elements.has(id), `missing #${id}`);
    return elements.get(id);
  };
  const video = Object.assign(get("v"), mediaState, {
    readyState: 0,
    paused: true,
    duration: NaN,
    currentTime: 0,
    muted: false,
    volume: 1,
    buffered: { length: 0 },
    playCalls: 0,
    play() {
      this.playCalls++;
      this.paused = false;
      return Promise.resolve();
    },
    pause() {
      this.paused = true;
      this.emit("pause");
    },
    load() {},
  });
  const document = Object.assign(new Target(), {
    getElementById: (id) => elements.get(id) ?? null,
    createElement: (tag) => new Element(tag),
    fullscreenElement: null,
    exitFullscreen() {
      this.fullscreenElement = null;
      this.emit("fullscreenchange");
      return Promise.resolve();
    },
  });
  document.documentElement = new Element("html");
  document.documentElement.requestFullscreen = function () {
    document.fullscreenElement = this;
    document.emit("fullscreenchange");
    return Promise.resolve();
  };

  const timers = new Map();
  let timerId = 0;
  let now = 0;
  let reloads = 0;
  const sandbox = {
    document,
    Hls,
    HTMLMediaElement: mediaState,
    location: {
      reload: () => {
        reloads++;
      },
    },
    setTimeout: (fn, ms = 0) => {
      timers.set(++timerId, { fn, at: now + ms });
      return timerId;
    },
    clearTimeout: (id) => timers.delete(id),
  };
  sandbox.window = sandbox;
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)];
  assert.equal(
    scripts.length,
    2,
    "expected only the HLS loader and the inline player script",
  );
  assert.equal(attributes(scripts[1][1]).nonce, options.nonce);
  runInNewContext(scripts[1][2], sandbox, {
    filename: "inline-player.js",
    timeout: 1000,
  });

  return {
    html,
    get,
    video,
    document,
    reloads: () => reloads,
    advance(ms) {
      const until = now + ms;
      // Execute queued work in browser order, including timers added by callbacks.
      for (let i = 0; i < 100; i++) {
        const [next] = [...timers].sort((a, b) => a[1].at - b[1].at);
        if (!next || next[1].at > until) {
          now = until;
          return;
        }
        const [id, { fn, at }] = next;
        timers.delete(id);
        now = at;
        fn();
      }
      assert.fail("player scheduled too many callbacks");
    },
  };
}

function firstPlayableFrame(video) {
  video.readyState = video.HAVE_CURRENT_DATA;
  video.emit("loadeddata");
  video.readyState = video.HAVE_FUTURE_DATA;
  video.emit("canplay");
}

function fakeHls() {
  return class Hls {
    static Events = {
      MANIFEST_PARSED: "manifestParsed",
      LEVEL_SWITCHED: "levelSwitched",
      ERROR: "error",
    };
    static ErrorTypes = { MEDIA_ERROR: "mediaError", NETWORK_ERROR: "networkError" };
    static isSupported() {
      return true;
    }

    handlers = new Map();
    levels = [{ height: 720 }, { height: 1080 }];
    starts = [];
    recoveries = 0;
    destroyed = false;

    constructor() {
      Hls.instance = this;
    }
    on(event, handler) {
      this.handlers.set(event, handler);
    }
    emit(event, data) {
      this.handlers.get(event)?.(event, data);
    }
    loadSource(src) {
      this.src = src;
    }
    attachMedia(video) {
      this.media = video;
    }
    startLoad(position) {
      this.starts.push(position);
    }
    recoverMediaError() {
      this.recoveries++;
    }
    destroy() {
      this.destroyed = true;
      this.handlers.clear();
    }
  };
}

test("renders red custom controls and keeps a single video with a default proxied subtitle track", () => {
  const subtitle = "https://cdn.example/جديد.vtt?sig=a&language=ar";
  const html = buildPlayerPage({ url: mp4, subtitle, subtitleLang: "ar" }, options);
  const [video] = [...html.matchAll(/<video\b([^>]*)>([\s\S]*?)<\/video>/g)];
  assert.equal((html.match(/<video\b/g) ?? []).length, 1);
  assert.equal(attributes(video[1]).id, "v");
  assert.ok(
    !("controls" in attributes(video[1])),
    "do not use Chromium's native control bar",
  );
  const track = attributes(video[2].match(/<track\b([^>]*)>/)[1]);
  assert.equal(track.kind, "subtitles");
  assert.equal(track.srclang, "ar");
  assert.ok("default" in track);
  assertProxy(track.src, subtitle);
  assert.match(html, /--red\s*:\s*#e50914\b/i);
  assert.match(html, /\.seek-fill\s*\{[^}]*background:\s*var\(--red\)/);
  assert.match(html, /#vol\s*\{[^}]*accent-color:\s*var\(--red\)/);
});

test("keeps the loading screen through metadata and play until a frame is available", () => {
  const { get, video, advance } = openPlayer({
    labels: { loading: "Preparing video…" },
  });
  const loader = get("loader");
  assert.equal(loader.hidden, false);
  assert.equal(get("loaderText").textContent, "Preparing video…");
  assert.ok(get("buffer").hidden);
  assert.ok(get("error").hidden);

  video.duration = 120;
  video.readyState = video.HAVE_METADATA;
  video.emit("loadedmetadata");
  video.emit("play"); // A pending play request is not proof of a frame.
  advance(1000);
  assert.equal(loader.hidden, false);

  firstPlayableFrame(video);
  advance(1000);
  assert.ok(loader.hidden);
  assert.ok(get("buffer").hidden);
});

test("shows buffering after startup and clears it on playback recovery without restoring the loader", () => {
  const { get, video, advance } = openPlayer();
  video.emit("waiting");
  assert.equal(get("loader").hidden, false);
  assert.ok(get("buffer").hidden);

  firstPlayableFrame(video);
  video.emit("playing");
  // A stall can arrive before the loading overlay finishes fading.
  video.readyState = video.HAVE_CURRENT_DATA;
  video.emit("waiting");
  advance(1000);
  assert.ok(get("loader").hidden);
  assert.equal(get("buffer").hidden, false);

  video.readyState = video.HAVE_FUTURE_DATA;
  video.emit("playing");
  advance(1000);
  assert.ok(get("buffer").hidden);
  assert.ok(get("loader").hidden);
});

test("preserves configurable text as text and embeds script data without closing the script", () => {
  const label = 'Play "ตอนนี้" & <b>🎥</b> </ScRiPt>';
  const url =
    'https://cdn.example/視聴.mp4?sig="</ScRiPt>&note=one\u2028two\u2029three';
  const { html, get, video } = openPlayer({
    url,
    labels: { loading: label, play: label, pause: label },
    qualities: [
      { label, url },
      { label: "720p", url: mp4 },
    ],
  });
  assert.doesNotMatch(html, /<b>🎥<\/b>/);
  assert.equal(get("loaderText").textContent, label);
  assert.equal(get("playBtn").getAttribute("aria-label"), label);
  assert.equal(get("qmenu").children[0].textContent, label);
  assertProxy(video.src, url);
});

test("MP4 starts at the requested offset and keeps the selected quality highlighted when switching", () => {
  const other = "https://cdn.example/video-720.mp4";
  const { get, video } = openPlayer({
    startTime: 42.5,
    qualities: [
      { label: "720p", url: other },
      { label: "1080p", url: mp4 },
    ],
  });
  const openMenu = () => get("qbtn").emit("click");
  const activeLabels = () =>
    get("qmenu")
      .children.filter((item) => item.classList.contains("qitem--active"))
      .map((item) => item.textContent);
  assertProxy(video.src, mp4);
  assert.ok(video.playCalls > 0);
  assert.equal(get("qwrap").hidden, false);
  openMenu();
  assert.deepEqual(activeLabels(), ["1080p"]);
  assert.equal(get("qlabel").textContent, "1080p");

  video.duration = 180;
  video.emit("loadedmetadata");
  assert.equal(video.currentTime, 42.5);
  video.currentTime = 76.25;
  const before = video.playCalls;
  get("qmenu").children[0].emit("click");
  assert.ok(get("qmenu").hidden);
  assertProxy(video.src, other);
  assert.equal(get("qlabel").textContent, "720p");
  video.currentTime = 0; // Loading a new src resets the browser's media position.
  video.emit("loadedmetadata");
  assert.equal(video.currentTime, 76.25);
  assert.ok(video.playCalls > before, "switching quality resumes playback");
  openMenu();
  assert.deepEqual(activeLabels(), ["720p"]);
});

test("one MP4 quality is not shown as a choice and a native error offers a manual retry", () => {
  const { get, video, reloads } = openPlayer({
    qualities: [{ label: "1080p", url: mp4 }],
  });
  assert.ok(get("qwrap").hidden);
  video.emit("error");
  assert.equal(get("error").hidden, false);
  assert.ok(get("loader").hidden);
  assert.ok(get("buffer").hidden);
  assert.equal(reloads(), 0);
  get("retry").emit("click");
  assert.equal(reloads(), 1);
});

for (const type of ["MEDIA_ERROR", "NETWORK_ERROR"]) {
  test(`bounds repeated fatal HLS ${type === "MEDIA_ERROR" ? "media" : "network"} failures`, () => {
    const Hls = fakeHls();
    const { get, video, advance, reloads } = openPlayer(
      { url: hlsUrl, kind: "m3u8", startTime: 36 },
      Hls,
    );
    const hls = Hls.instance;
    assertProxy(hls.src, hlsUrl);
    assert.equal(hls.media, video);
    hls.emit(Hls.Events.MANIFEST_PARSED);
    assert.deepEqual(hls.starts, [36]);
    assert.ok(video.playCalls > 0);

    const attempts = () => hls.recoveries + hls.starts.length - 1;
    const failure = { type: Hls.ErrorTypes[type], fatal: true };
    hls.emit(Hls.Events.ERROR, { ...failure, fatal: false });
    advance(10000);
    assert.equal(attempts(), 0);
    assert.ok(get("error").hidden);

    for (let i = 0; i < 10 && get("error").hidden; i++) {
      hls.emit(Hls.Events.ERROR, failure);
      advance(10000);
    }
    assert.equal(
      get("error").hidden,
      false,
      "unrecoverable HLS must stop retrying and offer an error state",
    );
    assert.ok(attempts() > 0, "give a recoverable fatal error a chance to retry");
    assert.ok(hls.destroyed);
    assert.ok(get("loader").hidden);
    assert.ok(get("buffer").hidden);
    assert.equal(reloads(), 0, "the page only reloads on explicit retry");
    const terminalAttempts = attempts();
    hls.emit(Hls.Events.ERROR, failure);
    advance(10000);
    assert.equal(attempts(), terminalAttempts);
  });
}

test("keyboard play, seek and fullscreen work with the same controls as clicks", () => {
  const { get, video, document } = openPlayer();
  const key = (value, fields) => document.emit("keydown", { key: value, ...fields });
  assert.ok(key(" ").defaultPrevented);
  assert.ok(video.paused);
  key("k");
  assert.equal(video.paused, false);
  video.duration = 100;
  video.currentTime = 3;
  key("ArrowLeft");
  assert.equal(video.currentTime, 0);
  key("ArrowRight");
  assert.equal(video.currentTime, 10);
  assert.equal(key("ArrowRight", { ctrlKey: true }).defaultPrevented, false);
  assert.equal(video.currentTime, 10);
  video.currentTime = 97;
  key("ArrowRight");
  assert.equal(video.currentTime, 100);

  const full = get("fsBtn");
  assert.equal(full.getAttribute("aria-label"), "Fullscreen");
  key("f");
  assert.equal(document.fullscreenElement, document.documentElement);
  assert.equal(full.getAttribute("aria-label"), "Exit fullscreen");
  full.emit("click");
  assert.equal(document.fullscreenElement, null);
  assert.equal(full.getAttribute("aria-label"), "Fullscreen");
});

test("the control bar shows elapsed and total time, and the quality button lives in it", () => {
  const { html, get, video } = openPlayer({
    qualities: [
      { label: "720p", url: "https://cdn.example/video-720.mp4" },
      { label: "1080p", url: mp4 },
    ],
  });
  // The quality button is part of the bottom bar, right before fullscreen.
  const controls = html.indexOf('id="controls"');
  const quality = html.indexOf('id="qwrap"');
  const fullscreen = html.indexOf('id="fsBtn"');
  const volume = html.indexOf('id="vol"');
  const time = html.indexOf('id="timeCur"');
  assert.ok(controls < quality && quality < fullscreen, "quality sits in the bar");
  assert.ok(volume < time, "the clock follows the volume control");

  video.duration = 7500; // 2:05:00
  video.currentTime = 61.5;
  video.emit("timeupdate");
  assert.equal(get("timeCur").textContent, "1:01");
  assert.equal(get("timeDur").textContent, "2:05:00");

  video.currentTime = 0;
  video.emit("timeupdate");
  assert.equal(get("timeCur").textContent, "0:00");
});

test("every subtitle the source ships becomes a track of the single video", () => {
  const html = buildPlayerPage(
    {
      url: mp4,
      kind: "mp4",
      subtitle: "https://cdn.example/ar.vtt",
      subtitleLang: "ar",
      subtitles: [
        { url: "https://cdn.example/en.vtt", lang: "en", label: "English" },
        { url: "https://cdn.example/fr.vtt", lang: "fr", label: "Français" },
        { url: "https://cdn.example/ar.vtt" },
      ],
    },
    options,
  );
  const tracks = [...html.matchAll(/<track\b([^>]*)>/g)].map(([, attrs]) => attributes(attrs));
  assert.equal(tracks.length, 3, "the duplicate URL is not repeated");
  assert.deepEqual(
    tracks.map((track) => track.label),
    ["Subtitles", "English", "Français"],
  );
  assert.equal(tracks.filter((track) => "default" in track).length, 1);
  assertProxy(tracks[1].src, "https://cdn.example/en.vtt");

  // A source that ships only its own tracks shows the first of them, as that
  // source's own player would.
  const own = buildPlayerPage(
    {
      url: mp4,
      kind: "mp4",
      subtitles: [{ url: "https://cdn.example/en.vtt", lang: "en", label: "English" }],
    },
    options,
  );
  const [first] = [...own.matchAll(/<track\b([^>]*)>/g)].map(([, attrs]) => attributes(attrs));
  assert.ok("default" in first);
});

test("the player's own subtitle menu lists the source tracks, turns them off and scales the text", () => {
  const { get, video } = openPlayer({
    subtitles: [
      { url: "https://cdn.example/en.srt", lang: "en", label: "English" },
      { url: "https://cdn.example/ar.srt", lang: "ar", label: "Arabic" },
    ],
  });
  // The tracks the browser built from the source's list.
  video.textTracks = Object.assign(
    [
      { label: "English", language: "en", mode: "showing" },
      { label: "Arabic", language: "ar", mode: "disabled" },
    ],
    { addEventListener() {} },
  );

  const button = get("swrap");
  assert.equal(button.hidden, false, "a source with tracks shows the button");
  const items = () => {
    const menu = get("smenu");
    const sizes = menu.children.find((child) => child.classList.contains("sub-sizes"));
    return [
      ...menu.children.filter((item) => item.classList.contains("qitem")),
      ...(sizes ? sizes.children.filter((item) => item.classList.contains("qitem")) : []),
    ];
  };

  get("sbtn").emit("click");
  assert.equal(get("smenu").hidden, false);
  assert.deepEqual(
    items().map((item) => item.textContent),
    ["Off", "English", "Arabic", "S", "M", "L", "XL"],
  );
  // The track that is showing is the one marked.
  assert.deepEqual(
    items().filter((item) => item.classList.contains("qitem--active")).map((item) => item.textContent),
    ["English", "M"],
  );

  items()[2].emit("click"); // Arabic
  assert.equal(video.textTracks[1].mode, "showing");
  assert.equal(video.textTracks[0].mode, "disabled");
  assert.equal(get("slabel").textContent, "Arabic");
  assert.ok(get("smenu").hidden, "picking closes the menu");

  get("sbtn").emit("click");
  items().find((item) => item.textContent === "L").emit("click");
  assert.equal(video.style["--cue-size"], "1.3em");
  // re-open: the size the viewer chose is the marked one
  get("sbtn").emit("click");
  assert.deepEqual(
    items().filter((item) => item.classList.contains("qitem--active")).map((item) => item.textContent),
    ["Arabic", "L"],
  );

  items()[0].emit("click"); // Off
  assert.equal(video.textTracks[0].mode, "disabled");
  assert.equal(video.textTracks[1].mode, "disabled");
  assert.equal(get("slabel").textContent, "Off");
});
