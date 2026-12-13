// ── The app's own player page ────────────────────────────────────────────────
// Every title-resolved source (Arabic tier, native EmbedWave) and HiAnime is
// played by this page, served from the local 127.0.0.1 server so that media
// requests can go through /proxy with the exact per-source headers.
//
// It used to be a bare <video controls>: Chromium's native controls, a black
// rectangle until the first frame, and no way to tell a stall from a failure.
// The page now carries the app's look (red accent, same icon language) and
// says what it is doing: a loading screen until the picture arrives, a small
// spinner while it buffers, and a retry when the stream fails.
//
// The host page keeps reading this <video> through the main process
// (progress, resume, ±90 s skip, the app's own subtitle layer), so nothing
// here may hide the element or replace it: one <video id="v"> stays the single
// media element of the page.
//
// CommonJS on purpose: the main process cannot load .mjs from inside an asar.

"use strict";

const DEFAULT_LABELS = {
  loading: "Loading…",
  buffering: "Buffering…",
  error: "This stream could not be played.",
  retry: "Try again",
  play: "Play",
  pause: "Pause",
  mute: "Mute",
  unmute: "Unmute",
  fullscreen: "Fullscreen",
  exitFullscreen: "Exit fullscreen",
  quality: "Quality",
  auto: "Auto",
  seek: "Seek",
  volume: "Volume",
  subtitles: "Subtitles",
  off: "Off",
  textSize: "Text size",
};

const LABEL_KEYS = Object.keys(DEFAULT_LABELS);
/** Console prefix the VOD pages listen for to follow a quality switch. */
const QUALITY_SIGNAL = "__streambert_quality:";

function escapeHtmlAttr(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function jsonForScript(value) {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/** Dots are escaped so the app's m3u8 request interception ignores the proxy URL. */
function proxied(target, token) {
  return `/proxy?t=${token}&url=${encodeURIComponent(target).replace(/\./g, "%2E")}`;
}

/** Keep only known labels, each a short single-line string. */
function cleanLabels(input) {
  const out = {};
  if (!input || typeof input !== "object") return out;
  for (const key of LABEL_KEYS) {
    const value = input[key];
    if (typeof value !== "string") continue;
    const text = value.replace(/\p{Cc}/gu, " ").trim().slice(0, 100);
    if (text) out[key] = text;
  }
  return out;
}

/**
 * @param {object} config
 * @param {string} config.url          stream URL (proxied here, never loaded directly)
 * @param {"mp4"|"m3u8"} [config.kind]
 * @param {string|null} [config.subtitle]
 * @param {string} [config.subtitleLang]
 * @param {Array<{url: string, lang?: string, label?: string}>} [config.subtitles] extra tracks
 * @param {number} [config.startTime]
 * @param {Array<{label: string, url: string}>} [config.qualities]
 * @param {object} [config.labels]     overrides for DEFAULT_LABELS
 * @param {{token: string, nonce: string}} options
 * @returns {string} the whole page
 */
function buildPlayerPage(config = {}, { token = "", nonce = "" } = {}) {
  const labels = { ...DEFAULT_LABELS, ...cleanLabels(config.labels) };
  const isHls = config.kind === "m3u8";
  const start = Number.isFinite(Number(config.startTime))
    ? Math.max(0, Number(config.startTime))
    : 0;
  const accent = /^#[0-9a-f]{6}$/i.test(config.accent || "") ? config.accent : "#e50914";
  const language = /^[a-z]{2,3}(?:-[a-zA-Z0-9]{2,8}){0,2}$/.test(config.language || "") ? config.language : "en";
  // Every subtitle the source offers becomes a track of the single <video>;
  // the host lists them and switches them from the app's subtitle panel.
  const tracks = [];
  const addTrack = (url, lang, label, isDefault) => {
    if (typeof url !== "string" || !url) return;
    if (tracks.some((entry) => entry.url === url)) return;
    tracks.push({ url, lang: lang || "und", label: label || "Subtitles", isDefault });
  };
  if (config.subtitle) addTrack(config.subtitle, config.subtitleLang || "en", "Subtitles", true);
  for (const entry of Array.isArray(config.subtitles) ? config.subtitles : []) {
    // A source that ships its own tracks and no primary one shows the first
    // of them, exactly as that source's own player would.
    addTrack(entry?.url ?? entry, entry?.lang || entry?.language, entry?.label, !tracks.some((track) => track.isDefault));
  }
  const track = tracks
    .map(
      (entry) =>
        `<track kind="subtitles" src="${escapeHtmlAttr(proxied(entry.url, token))}" srclang="${escapeHtmlAttr(entry.lang)}" label="${escapeHtmlAttr(entry.label)}"${entry.isDefault ? " default" : ""}>`,
    )
    .join("");
  const qualities = (config.qualities || []).flatMap((entry, index) =>
    entry && typeof entry.url === "string" && entry.url
      ? [{ label: String(entry.label || labels.quality), url: entry.url, slot: entry.slot ?? index }]
      : [],
  );
  const safeToken = escapeHtmlAttr(token);
  const safeNonce = escapeHtmlAttr(nonce);

  return `<!DOCTYPE html>
<html lang="${language}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
:root{
  color-scheme:dark;
  --red:${accent}; --red2:color-mix(in srgb,var(--red) 68%,white); --red-dim:color-mix(in srgb,var(--red) 22%,transparent);
  --text:#f0f0f0; --text2:#c0c0c0; --text3:#909090;
  --panel:rgba(14,14,14,.88); --line:rgba(255,255,255,.14);
}
*{margin:0;padding:0;box-sizing:border-box}
html,body{width:100%;height:100%;background:#000;overflow:hidden;
  font-family:system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",sans-serif;color:var(--text)}
#stage{position:fixed;inset:0;background:#000;user-select:none;-webkit-user-select:none}
#stage.idle{cursor:none}
video{width:100%;height:100%;object-fit:contain;display:block;background:#000}
video::cue{font-size:var(--cue-size,1em)}

.overlay{position:absolute;inset:0;z-index:6;display:flex;flex-direction:column;
  align-items:center;justify-content:center;gap:14px;padding:24px;text-align:center;
  background:radial-gradient(ellipse at center,#141414 0%,#0a0a0a 60%,#000 100%);
  transition:opacity .35s ease}
.overlay[hidden]{display:none}
.overlay--fade{opacity:0;pointer-events:none}
.overlay-text{font-size:14px;color:var(--text2);max-width:80%}
.overlay-title{font-size:13px;letter-spacing:.14em;text-transform:uppercase;color:var(--red);font-weight:700}
.ring{width:54px;height:54px;border-radius:50%;border:3px solid rgba(255,255,255,.12);
  border-top-color:var(--red);animation:spin .8s linear infinite}
.ring--small{width:34px;height:34px;border-width:2px}
@keyframes spin{to{transform:rotate(360deg)}}
.buffer{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:5;
  padding:10px;border-radius:50%;background:rgba(0,0,0,.45);pointer-events:none}
.buffer[hidden]{display:none}
.err-icon{width:44px;height:44px;border-radius:50%;border:2px solid var(--red);color:var(--red);
  display:flex;align-items:center;justify-content:center;font-size:24px;font-weight:700}
#retry{background:var(--red);color:#fff;border:none;border-radius:8px;padding:9px 18px;
  font-size:13px;font-weight:700;cursor:pointer}
#retry:hover{background:var(--red2)}

.big-play{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:4;
  width:76px;height:76px;border-radius:50%;border:2px solid rgba(255,255,255,.25);
  background:rgba(0,0,0,.55);color:#fff;cursor:pointer;display:flex;align-items:center;justify-content:center;
  transition:background .15s ease,border-color .15s ease,transform .15s ease}
.big-play[hidden]{display:none}
.big-play:hover{background:var(--red);border-color:var(--red);transform:translate(-50%,-50%) scale(1.06)}
.big-play svg{width:30px;height:30px}

.controls{position:absolute;left:0;right:0;bottom:0;z-index:7;padding:22px 14px 10px;
  background:linear-gradient(180deg,rgba(0,0,0,0) 0%,rgba(0,0,0,.72) 45%,rgba(0,0,0,.9) 100%);
  transition:opacity .25s ease}
#stage.idle .controls:not(:focus-within){opacity:0;pointer-events:none}
.row{display:flex;align-items:center;gap:8px;margin-top:8px}
.spacer{flex:1}
.btn{background:none;border:none;color:var(--text);width:34px;height:34px;border-radius:8px;flex-shrink:0;
  display:flex;align-items:center;justify-content:center;cursor:pointer;transition:background .15s ease,color .15s ease}
#playBtn,.btn:hover{background:var(--red-dim);color:#fff}
button:focus-visible,input:focus-visible,[role=slider]:focus-visible{outline:2px solid var(--red2);outline-offset:2px}
.btn svg{width:20px;height:20px}
.btn .ico-pause,.btn .ico-mute,.btn .ico-fs-exit{display:none}
.btn.is-playing .ico-play{display:none}
.btn.is-playing .ico-pause{display:block}
.btn.is-muted .ico-vol{display:none}
.btn.is-muted .ico-mute{display:block}
.btn.is-fullscreen .ico-fs{display:none}
.btn.is-fullscreen .ico-fs-exit{display:block}
.time{display:flex;align-items:center;gap:4px;font-size:12px;color:var(--text2);
  font-variant-numeric:tabular-nums;white-space:nowrap;padding:0 4px}
.time b{font-weight:600;color:var(--text)}
.vol{display:flex;align-items:center;gap:4px}
#vol{accent-color:var(--red);appearance:none;width:84px;height:24px;background:none;cursor:pointer}
#vol::-webkit-slider-runnable-track{height:4px;border-radius:8px;background:linear-gradient(to right,var(--red) var(--fill),#ffffff50 var(--fill))}
#vol::-webkit-slider-thumb{appearance:none;width:14px;height:14px;margin-top:-5px;border-radius:50%;background:white;border:2px solid var(--red)}
#vol:focus-visible{outline:1px solid var(--red2);outline-offset:2px}

.seek{position:relative;height:16px;display:flex;align-items:center;cursor:pointer;touch-action:none}
.seek-track{position:relative;width:100%;height:4px;border-radius:2px;background:rgba(255,255,255,.18);overflow:hidden}
.seek-track::before{content:"";position:absolute;inset:0;width:var(--buffered,0%);background:rgba(255,255,255,.28)}
.seek-fill{position:relative;height:100%;width:0;background:var(--red)}
.seek-thumb{position:absolute;top:50%;left:0;width:12px;height:12px;border-radius:50%;
  background:#fff;box-shadow:0 0 0 3px rgba(229,9,20,.35);transform:translate(-50%,-50%);
  transition:transform .12s ease}
.seek:hover .seek-thumb,.seek.is-dragging .seek-thumb{transform:translate(-50%,-50%) scale(1.25)}
.seek-tip{position:absolute;bottom:18px;transform:translateX(-50%);padding:3px 7px;border-radius:6px;
  background:var(--panel);border:1px solid var(--line);font-size:11px;color:var(--text);
  font-variant-numeric:tabular-nums;pointer-events:none;white-space:nowrap}
.seek-tip[hidden]{display:none}

.qwrap{position:relative;flex-shrink:0}
.qwrap[hidden],.controls[hidden]{display:none}
.qbtn{background:var(--panel);border:1px solid var(--line);color:var(--text);
  border-radius:8px;padding:7px 11px;font-size:12px;font-weight:600;cursor:pointer;max-width:min(33vw,190px);
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.qbtn:hover,.qbtn[aria-expanded=true]{background:var(--red-dim);border-color:var(--red)}
.qmenu{position:absolute;right:0;bottom:calc(100% + 8px);z-index:9;min-width:132px;max-width:80vw;max-height:min(240px,60vh);overflow:auto;
  background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:4px;
  display:flex;flex-direction:column;gap:2px;backdrop-filter:blur(8px)}
.qmenu[hidden]{display:none}
.qitem{background:none;border:none;color:var(--text2);text-align:left;padding:7px 10px;font-size:12px;
  border-radius:6px;cursor:pointer;overflow-wrap:anywhere}
.qitem:hover{background:rgba(255,255,255,.1);color:#fff}
.qitem--active{color:#fff;background:var(--red-dim)}
.sub-sizes{display:flex;align-items:center;gap:4px;padding:6px 8px 2px;border-top:1px solid var(--line);margin-top:4px}
.sub-sizes span{font-size:11px;color:var(--text3);margin-right:auto}
.sub-sizes .qitem{padding:4px 8px;text-align:center}
@media(max-width:360px){.controls{padding:12px 10px 6px}.row{gap:4px}#vol{width:44px}}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}
</style>
</head><body data-streambert-player>
<div id="stage">
  <video id="v" playsinline autoplay preload="auto">${track}</video>

  <div id="loader" class="overlay">
    <div class="overlay-title">Streambert</div>
    <div class="ring"></div>
    <div class="overlay-text" id="loaderText">${escapeHtmlAttr(labels.loading)}</div>
  </div>

  <div id="buffer" class="buffer" hidden><div class="ring ring--small"></div></div>

  <div id="error" class="overlay" hidden>
    <div class="err-icon">!</div>
    <div class="overlay-text" id="errorText">${escapeHtmlAttr(labels.error)}</div>
    <button id="retry" type="button">${escapeHtmlAttr(labels.retry)}</button>
  </div>

  <button id="bigPlay" class="big-play" type="button" aria-label="${escapeHtmlAttr(labels.play)}" hidden>
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l11-6.5-11-6.5Z"/></svg>
  </button>

  <div id="controls" class="controls">
    <div id="seek" class="seek" role="slider" aria-label="${escapeHtmlAttr(labels.seek)}" aria-valuemin="0" aria-valuemax="100" tabindex="0">
      <div class="seek-track"><div id="seekFill" class="seek-fill"></div></div>
      <div id="seekThumb" class="seek-thumb"></div>
      <div id="seekTip" class="seek-tip" hidden></div>
    </div>
    <div class="row">
      <button id="playBtn" class="btn" type="button" aria-label="${escapeHtmlAttr(labels.play)}">
        <svg class="ico-play" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l11-6.5-11-6.5Z"/></svg>
        <svg class="ico-pause" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="7" y="5" width="3.6" height="14" rx="1.1"/><rect x="13.4" y="5" width="3.6" height="14" rx="1.1"/></svg>
      </button>
      <div class="vol">
        <button id="muteBtn" class="btn" type="button" aria-label="${escapeHtmlAttr(labels.mute)}">
          <svg class="ico-vol" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 9.5v5h3.2L12 18.5v-13L7.2 9.5H4Z" fill="currentColor"/><path d="M15.5 9a4.2 4.2 0 0 1 0 6M18.2 6.6a8 8 0 0 1 0 10.8" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>
          <svg class="ico-mute" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 9.5v5h3.2L12 18.5v-13L7.2 9.5H4Z" fill="currentColor"/><path d="m16 9.5 4.5 5M20.5 9.5l-4.5 5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
        </button>
        <input id="vol" type="range" min="0" max="1" step="0.01" value="1" aria-label="${escapeHtmlAttr(labels.volume)}">
      </div>
      <span id="time" class="time"><b id="timeCur">0:00</b><span>/</span><span id="timeDur">0:00</span></span>
      <span class="spacer"></span>
      <div id="swrap" class="qwrap"${tracks.length ? "" : " hidden"}>
        <button id="sbtn" class="qbtn" type="button" title="${escapeHtmlAttr(labels.subtitles)}" aria-expanded="false"><span id="slabel">${escapeHtmlAttr(labels.off)}</span></button>
        <div id="smenu" class="qmenu" hidden></div>
      </div>
      <div id="qwrap" class="qwrap" hidden>
        <button id="qbtn" class="qbtn" type="button" title="${escapeHtmlAttr(labels.quality)}" aria-expanded="false"><span id="qlabel">${escapeHtmlAttr(labels.auto)}</span></button>
        <div id="qmenu" class="qmenu" hidden></div>
      </div>
      <button id="fsBtn" class="btn" type="button" aria-label="${escapeHtmlAttr(labels.fullscreen)}">
        <svg class="ico-fs" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M9 4H5.5A1.5 1.5 0 0 0 4 5.5V9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M4 15v3.5A1.5 1.5 0 0 0 5.5 20H9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
        <svg class="ico-fs-exit" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M9 9H5.5M9 9V5.5M15 9h3.5M15 9V5.5M15 15h3.5M15 15v3.5M9 15H5.5M9 15v3.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
      </button>
    </div>
  </div>
</div>
<script nonce="${safeNonce}" src="/hls.js?t=${safeToken}"></script>
<script nonce="${safeNonce}">
(function () {
  var video = document.getElementById('v');
  var stage = document.getElementById('stage');
  var loader = document.getElementById('loader');
  var loaderText = document.getElementById('loaderText');
  var buffer = document.getElementById('buffer');
  var errorBox = document.getElementById('error');
  var errorText = document.getElementById('errorText');
  var retry = document.getElementById('retry');
  var bigPlay = document.getElementById('bigPlay');
  var playBtn = document.getElementById('playBtn');
  var muteBtn = document.getElementById('muteBtn');
  var vol = document.getElementById('vol');
  var timeCur = document.getElementById('timeCur');
  var timeDur = document.getElementById('timeDur');
  var seek = document.getElementById('seek');
  var seekFill = document.getElementById('seekFill');
  var seekThumb = document.getElementById('seekThumb');
  var seekTip = document.getElementById('seekTip');
  var fsBtn = document.getElementById('fsBtn');

  var token = ${jsonForScript(token)};
  var proxyFor = function (u) {
    return '/proxy?t=' + token + '&url=' + encodeURIComponent(u).replace(/[.]/g, '%2E');
  };
  var src = proxyFor(${jsonForScript(config.url || "")});
  var isHls = ${jsonForScript(isHls)};
  var startTime = ${start};
  var qualities = ${jsonForScript(qualities)};
  var labels = ${jsonForScript(labels)};
  var QUALITY_SIGNAL = ${jsonForScript(QUALITY_SIGNAL)};
  var hasConfiguredTracks = ${jsonForScript(tracks.length > 0)};

  var qwrap = document.getElementById('qwrap');
  var qbtn = document.getElementById('qbtn');
  var qmenu = document.getElementById('qmenu');
  var qlabel = document.getElementById('qlabel');

  var swrap = document.getElementById('swrap');
  var sbtn = document.getElementById('sbtn');
  var smenu = document.getElementById('smenu');
  var slabel = document.getElementById('slabel');
  var subChoice = -1;
  var subSize = 1;

  var hls = null;
  var hideTimer = null;
  var dragging = false;
  var started = false;
  var lastVolume = 1;
  var retryTimer = null;
  var attempts = { media: 0, network: 0 };
  var activeQuality = -1;
  var lastEmitted = -1;

  // ── helpers ───────────────────────────────────────────────────────────────
  function clock(seconds) {
    var total = Math.max(0, Math.floor(Number(seconds) || 0));
    var h = Math.floor(total / 3600);
    var m = Math.floor((total % 3600) / 60);
    var s = total % 60;
    var pad = function (v) { return (v < 10 ? '0' : '') + v; };
    return h > 0 ? h + ':' + pad(m) + ':' + pad(s) : m + ':' + pad(s);
  }

  function showControls() {
    stage.classList.remove('idle');
    clearTimeout(hideTimer);
    if (video.paused || !qmenu.hidden || !smenu.hidden) return;
    hideTimer = setTimeout(function () { stage.classList.add('idle'); }, 2600);
  }

  function hideLoader() {
    loader.classList.add('overlay--fade');
    setTimeout(function () { loader.hidden = true; }, 380);
  }

  // The loader is still covering the picture while it fades out; a stall in
  // that window belongs to the startup screen, not to the buffering spinner.
  function loaderGone() {
    return loader.hidden || loader.classList.contains('overlay--fade');
  }

  function showError(message) {
    if (message) errorText.textContent = message;
    errorBox.hidden = false;
    loader.hidden = true;
    buffer.hidden = true;
    bigPlay.hidden = true;
  }

  function togglePlay() {
    if (video.paused) {
      var p = video.play();
      if (p && p.catch) p.catch(function () { bigPlay.hidden = false; });
    } else {
      video.pause();
    }
  }

  function setVolume(value) {
    video.muted = false;
    video.volume = Math.max(0, Math.min(1, value));
    if (video.volume > 0) lastVolume = video.volume;
  }

  function toggleMute() {
    if (video.muted || video.volume === 0) {
      video.muted = false;
      video.volume = lastVolume || 1;
    } else {
      lastVolume = video.volume;
      video.muted = true;
    }
  }

  function toggleFullscreen() {
    var doc = document;
    if (doc.fullscreenElement || doc.webkitFullscreenElement) {
      var exit = doc.exitFullscreen || doc.webkitExitFullscreen;
      if (exit) { var p = exit.call(doc); if (p && p.catch) p.catch(function () {}); }
      return;
    }
    // The app owns fullscreen: its bridge turns this request into the host
    // fullscreening the player wrapper, so its overlays stay visible.
    var el = doc.documentElement;
    var request = el.requestFullscreen || el.webkitRequestFullscreen;
    if (!request) return;
    var q = request.call(el);
    if (q && q.catch) q.catch(function () {});
  }

  function ratioFromEvent(event) {
    var rect = seek.getBoundingClientRect();
    if (!rect.width) return 0;
    return Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
  }

  function seekTo(ratio) {
    var duration = video.duration;
    if (!isFinite(duration) || duration <= 0) return;
    video.currentTime = ratio * duration;
  }

  function emitQuality() {
    if (isHls || activeQuality < 0 || lastEmitted === activeQuality) return;
    var entry = qualities[activeQuality];
    if (!entry) return;
    lastEmitted = activeQuality;
    try { console.info(QUALITY_SIGNAL + entry.slot); } catch (e) {}
  }

  function updateProgress() {
    var duration = video.duration;
    var current = video.currentTime || 0;
    var ratio = isFinite(duration) && duration > 0 ? Math.min(1, current / duration) : 0;
    seekFill.style.width = (ratio * 100) + '%';
    seekThumb.style.left = (ratio * 100) + '%';
    timeCur.textContent = clock(current);
    timeDur.textContent = clock(isFinite(duration) ? duration : 0);
    seek.setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
  }

  function updateBuffered() {
    var duration = video.duration;
    if (!isFinite(duration) || duration <= 0 || !video.buffered.length) return;
    var end = video.buffered.end(video.buffered.length - 1);
    seek.style.setProperty('--buffered', Math.min(100, (end / duration) * 100) + '%');
  }

  function updateState() {
    playBtn.classList.toggle('is-playing', !video.paused);
    playBtn.setAttribute('aria-label', video.paused ? labels.play : labels.pause);
    bigPlay.hidden = !video.paused || !started;
    muteBtn.classList.toggle('is-muted', video.muted || video.volume === 0);
    muteBtn.setAttribute('aria-label', video.muted || video.volume === 0 ? labels.unmute : labels.mute);
    if (!dragging) vol.value = String(video.muted ? 0 : video.volume);
    vol.style.setProperty('--fill', (Number(vol.value) * 100) + '%');
  }

  function updateFullscreen() {
    var active = !!(document.fullscreenElement || document.webkitFullscreenElement);
    fsBtn.classList.toggle('is-fullscreen', active);
    fsBtn.setAttribute('aria-label', active ? labels.exitFullscreen : labels.fullscreen);
  }

  // ── quality menu ──────────────────────────────────────────────────────────
  function buildMenu(items, activeIndex, onPick) {
    qmenu.innerHTML = '';
    items.forEach(function (item, index) {
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'qitem' + (index === activeIndex ? ' qitem--active' : '');
      button.textContent = item.label;
      button.addEventListener('click', function () {
        closeMenu();
        onPick(item, index);
        showControls();
      });
      qmenu.appendChild(button);
    });
    // a single option is not a choice
    qwrap.hidden = items.length < 2;
  }

  function closeMenu() {
    qmenu.hidden = true;
    qbtn.setAttribute('aria-expanded', 'false');
  }

  // ── subtitles ─────────────────────────────────────────────────────────────
  // Every track of the single media element: the source's own tracks, the ones
  // hls.js builds from the manifest, and the app's default. The menu works on
  // the browser's own list, so whatever renders on screen is what it shows.
  function trackList() {
    try { return Array.prototype.slice.call(video.textTracks || []); } catch (e) { return []; }
  }

  function hlsIndexOf(track) {
    if (!hls || !Array.isArray(hls.subtitleTracks)) return -1;
    for (var i = 0; i < hls.subtitleTracks.length; i++) {
      var entry = hls.subtitleTracks[i];
      if ((entry.name || '') === (track.label || '') && (entry.lang || '') === (track.language || '')) return i;
    }
    return -1;
  }

  function hostCaptionLock() {
    return !!(window.__streambertCaptions && window.__streambertCaptions.off);
  }

  function stopHostCaptionLock() {
    // The app switches provider captions off with a loop; a choice made here
    // has to end that loop or it would undo it a second later.
    var state = window.__streambertCaptions;
    if (!state) return;
    state.off = false;
    state.scheduled = false;
    if (state.timer) { clearInterval(state.timer); state.timer = null; }
    if (state.observer) { try { state.observer.disconnect(); } catch (e) {} state.observer = null; }
    if (state.sheet) {
      try {
        document.adoptedStyleSheets = document.adoptedStyleSheets
          .filter(function (sheet) { return sheet !== state.sheet; });
      } catch (e) {}
      state.sheet = null;
    }
  }

  function applySubs() {
    var list = trackList();
    for (var i = 0; i < list.length; i++) {
      var mode = i === subChoice ? 'showing' : 'disabled';
      if (list[i].mode !== mode) { try { list[i].mode = mode; } catch (e) {} }
    }
    if (hls) {
      try {
        var index = subChoice >= 0 && list[subChoice] ? hlsIndexOf(list[subChoice]) : -1;
        if (index >= 0) { hls.subtitleTrack = index; hls.subtitleDisplay = true; }
        else {
          if ('subtitleTrack' in hls) hls.subtitleTrack = -1;
          if ('subtitleDisplay' in hls) hls.subtitleDisplay = false;
        }
      } catch (e) {}
    }
    var active = subChoice >= 0 ? list[subChoice] : null;
    slabel.textContent = active ? (active.label || active.language || labels.subtitles) : labels.off;
  }

  // hls.js re-enables the rendition it manages and a quality switch rebuilds
  // the track list; a deliberate choice is re-asserted when that happens.
  function assertChoice() {
    // The app's own subtitle layer owns the tracks while it switches the
    // provider's captions off; the page must not undo that behind its back.
    if (subChoice < 0 || hostCaptionLock()) return;
    var list = trackList();
    var showing = 0;
    for (var i = 0; i < list.length; i++) {
      if (list[i].mode === 'showing') showing += 1;
    }
    if (!list[subChoice] || list[subChoice].mode !== 'showing' || showing > 1) applySubs();
  }

  function readChoice() {
    var list = trackList();
    subChoice = -1;
    for (var i = 0; i < list.length; i++) {
      if (list[i].mode === 'showing') { subChoice = i; break; }
    }
  }

  function buildSubMenu() {
    smenu.innerHTML = '';
    var list = trackList();
    var add = function (text, active, onPick) {
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'qitem' + (active ? ' qitem--active' : '');
      button.textContent = text;
      button.addEventListener('click', onPick);
      smenu.appendChild(button);
    };
    add(labels.off, subChoice < 0, function () {
      subChoice = -1;
      applySubs();
      closeSubMenu();
      showControls();
    });
    list.forEach(function (track, index) {
      add(track.label || track.language || (labels.subtitles + ' ' + (index + 1)), index === subChoice, function () {
        subChoice = index;
        stopHostCaptionLock();
        applySubs();
        closeSubMenu();
        showControls();
      });
    });
    var sizes = document.createElement('div');
    sizes.className = 'sub-sizes';
    var title = document.createElement('span');
    title.textContent = labels.textSize;
    sizes.appendChild(title);
    [[0.85, 'S'], [1, 'M'], [1.3, 'L'], [1.6, 'XL']].forEach(function (entry) {
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'qitem' + (subSize === entry[0] ? ' qitem--active' : '');
      button.textContent = entry[1];
      button.addEventListener('click', function () {
        subSize = entry[0];
        video.style.setProperty('--cue-size', subSize + 'em');
        buildSubMenu();
      });
      sizes.appendChild(button);
    });
    smenu.appendChild(sizes);
    swrap.hidden = list.length < 1;
  }

  function closeSubMenu() {
    smenu.hidden = true;
    sbtn.setAttribute('aria-expanded', 'false');
  }

  function refreshSubButton() {
    var list = trackList();
    // A source that ships tracks keeps the button even before the browser has
    // materialized them.
    swrap.hidden = list.length < 1 && !hasConfiguredTracks;
    if (swrap.hidden) return;
    if (hostCaptionLock()) {
      subChoice = -1;
      slabel.textContent = labels.off;
      return;
    }
    readChoice();
    var active = subChoice >= 0 ? list[subChoice] : null;
    slabel.textContent = active ? (active.label || active.language || labels.subtitles) : labels.off;
  }

  sbtn.addEventListener('click', function () {
    if (smenu.hidden) { readChoice(); buildSubMenu(); }
    smenu.hidden = !smenu.hidden;
    sbtn.setAttribute('aria-expanded', String(!smenu.hidden));
    showControls();
  });
  document.addEventListener('click', function (event) {
    if (!swrap.contains(event.target)) closeSubMenu();
  });
  try {
    video.textTracks.addEventListener('addtrack', function () {
      refreshSubButton();
      if (!smenu.hidden) buildSubMenu();
    });
    video.textTracks.addEventListener('change', function () {
      assertChoice();
      refreshSubButton();
      if (!smenu.hidden) { readChoice(); buildSubMenu(); }
    });
  } catch (e) {}
  ['playing', 'loadedmetadata', 'canplay'].forEach(function (type) {
    video.addEventListener(type, function () {
      assertChoice();
      refreshSubButton();
    });
  });
  refreshSubButton();

  qbtn.addEventListener('click', function () {
    qmenu.hidden = !qmenu.hidden;
    qbtn.setAttribute('aria-expanded', String(!qmenu.hidden));
    showControls();
  });
  document.addEventListener('click', function (event) {
    if (!qwrap.contains(event.target)) closeMenu();
  });

  // ── wiring ────────────────────────────────────────────────────────────────
  playBtn.addEventListener('click', togglePlay);
  bigPlay.addEventListener('click', togglePlay);
  video.addEventListener('click', togglePlay);
  video.addEventListener('dblclick', toggleFullscreen);
  muteBtn.addEventListener('click', toggleMute);
  fsBtn.addEventListener('click', toggleFullscreen);
  vol.addEventListener('input', function () { setVolume(Number(vol.value)); });
  retry.addEventListener('click', function () { location.reload(); });

  seek.addEventListener('pointerdown', function (event) {
    dragging = true;
    seek.classList.add('is-dragging');
    if (seek.setPointerCapture) seek.setPointerCapture(event.pointerId);
    seekTo(ratioFromEvent(event));
  });
  seek.addEventListener('pointermove', function (event) {
    var ratio = ratioFromEvent(event);
    if (dragging) seekTo(ratio);
    var duration = video.duration;
    if (isFinite(duration) && duration > 0) {
      seekTip.hidden = false;
      seekTip.style.left = (ratio * 100) + '%';
      seekTip.textContent = clock(ratio * duration);
    }
  });
  var endDrag = function (event) {
    if (!dragging) return;
    dragging = false;
    seek.classList.remove('is-dragging');
    if (seek.releasePointerCapture) {
      try { seek.releasePointerCapture(event.pointerId); } catch (e) {}
    }
  };
  seek.addEventListener('pointerup', endDrag);
  seek.addEventListener('pointercancel', endDrag);
  seek.addEventListener('pointerleave', function () { seekTip.hidden = true; });
  seek.addEventListener('keydown', function (event) {
    var duration = isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    if (!duration) return;
    var step = Math.max(1, duration * 0.02);
    var target = video.currentTime;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') target -= step;
    else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') target += step;
    else if (event.key === 'Home') target = 0;
    else if (event.key === 'End') target = duration;
    else return;
    event.preventDefault();
    event.stopPropagation();
    video.currentTime = Math.max(0, Math.min(duration, target));
    showControls();
  });

  stage.addEventListener('mousemove', showControls);
  stage.addEventListener('touchstart', showControls, { passive: true });
  document.addEventListener('keydown', function (event) {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.target === vol && event.key.startsWith('Arrow')) return;
    var key = event.key;
    if (key === ' ' || key === 'k' || key === 'K') { event.preventDefault(); togglePlay(); }
    else if (key === 'ArrowLeft') { event.preventDefault(); video.currentTime = Math.max(0, video.currentTime - 10); }
    else if (key === 'ArrowRight') { event.preventDefault(); video.currentTime = Math.min(video.duration || Infinity, video.currentTime + 10); }
    else if (key === 'ArrowUp') { event.preventDefault(); setVolume(video.volume + 0.05); }
    else if (key === 'ArrowDown') { event.preventDefault(); setVolume(video.volume - 0.05); }
    else if (key === 'm' || key === 'M') { toggleMute(); }
    else if (key === 'f' || key === 'F') { toggleFullscreen(); }
    else return;
    showControls();
  });

  video.addEventListener('loadedmetadata', function () { updateProgress(); updateBuffered(); });
  video.addEventListener('timeupdate', updateProgress);
  video.addEventListener('progress', updateBuffered);
  video.addEventListener('durationchange', updateProgress);
  video.addEventListener('volumechange', updateState);
  video.addEventListener('play', function () { started = true; updateState(); showControls(); });
  video.addEventListener('pause', function () { updateState(); showControls(); });
  video.addEventListener('playing', function () {
    started = true;
    buffer.hidden = true;
    hideLoader();
    // A stream that keeps playing earns a clean slate for the retry budget.
    attempts = { media: 0, network: 0 };
    emitQuality();
    updateState();
    showControls();
  });
  video.addEventListener('canplay', function () {
    buffer.hidden = true;
    hideLoader();
    emitQuality();
  });
  video.addEventListener('loadeddata', function () {
    buffer.hidden = true;
    hideLoader();
  });
  video.addEventListener('waiting', function () {
    if (loaderGone()) buffer.hidden = false;
    else loaderText.textContent = labels.buffering;
  });
  video.addEventListener('error', function () {
    if (hls) return; // hls.js reports its own failures below
    showError(labels.error);
  });
  document.addEventListener('fullscreenchange', updateFullscreen);
  document.addEventListener('webkitfullscreenchange', updateFullscreen);

  // ── source ────────────────────────────────────────────────────────────────
  function play() {
    var p = video.play();
    if (p && p.catch) {
      p.catch(function () { bigPlay.hidden = false; updateState(); });
    }
  }

  if (isHls && window.Hls && Hls.isSupported()) {
    hls = new Hls({ autoStartLoad: false });
    // The app's caption scripts look for the instance on the window.
    window.hls = hls;
    hls.loadSource(src);
    hls.attachMedia(video);
    hls.on(Hls.Events.MANIFEST_PARSED, function () {
      hls.startLevel = hls.levels.length - 1;
      hls.startLoad(startTime > 0 ? startTime : -1);
      play();
      var items = [{ label: labels.auto, level: -1 }].concat(
        hls.levels.map(function (level, index) {
          return {
            label: level.height
              ? level.height + 'p'
              : Math.max(1, Math.round((level.bitrate || 0) / 1000)) + ' kbps',
            level: index,
          };
        }),
      );
      buildMenu(items, 0, function (item) {
        hls.currentLevel = item.level;
        qlabel.textContent = item.label;
      });
    });
    hls.on(Hls.Events.LEVEL_SWITCHED, function (_event, data) {
      assertChoice();
      if (hls.autoLevelEnabled) {
        qlabel.textContent = labels.auto;
        return;
      }
      var level = hls.levels[data.level];
      qlabel.textContent = level && level.height ? level.height + 'p' : labels.auto;
    });
    hls.on(Hls.Events.SUBTITLE_TRACK_SWITCH || 'hlsSubtitleTrackSwitch', function () {
      assertChoice();
    });
    hls.on(Hls.Events.ERROR, function (_event, data) {
      if (!data || !data.fatal) return;
      // Two recovery attempts per class. A player that keeps failing is
      // dead: stop retrying and say so instead of spinning forever.
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR && attempts.media < 2) {
        attempts.media += 1;
        try { hls.recoverMediaError(); } catch (e) {}
        return;
      }
      if (data.type === Hls.ErrorTypes.NETWORK_ERROR && attempts.network < 2) {
        attempts.network += 1;
        try { hls.startLoad(); } catch (e) {}
        return;
      }
      try { hls.destroy(); } catch (err) {}
      hls = null;
      showError(labels.error);
    });
  } else {
    video.src = src;
    if (startTime > 0) {
      video.addEventListener('loadedmetadata', function () { video.currentTime = startTime; }, { once: true });
    }
    play();

    if (qualities.length > 1) {
      var showQualities = function (index) {
        activeQuality = index;
        lastEmitted = -1;
        qlabel.textContent = qualities[index] ? qualities[index].label : labels.auto;
        buildMenu(qualities, index, function (item, next) {
          if (next === activeQuality) return;
          var resumeAt = video.currentTime;
          showQualities(next);
          video.src = proxyFor(item.url);
          video.addEventListener('loadedmetadata', function () {
            video.currentTime = resumeAt;
            play();
          }, { once: true });
        });
      };
      showQualities(Math.max(0, qualities.findIndex(function (entry) { return entry.url === ${jsonForScript(config.url || "")}; })));
    }
  }

  updateState();
  updateFullscreen();
  showControls();
})();
</script>
</body></html>`;
}

module.exports = {
  buildPlayerPage,
  cleanLabels,
  DEFAULT_LABELS,
  QUALITY_SIGNAL,
  // exported for tests
  _internal: { escapeHtmlAttr, jsonForScript, proxied },
};
