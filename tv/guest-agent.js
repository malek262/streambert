// Injected by the Android host into every frame of the shell WebView at
// document start (WebViewCompat.addDocumentStartJavaScript, all origins).
//
// It only does anything inside a guest frame: the shell's own top frame is
// skipped. It reports the frame's <video> elements to the shell and applies
// the commands the shell sends back, relaying them to nested frames because
// the providers put the real player one or two iframes deep.

(() => {
  if (window.__streambertAgent) return;
  window.__streambertAgent = true;
  if (window === window.top) return;

  const FRAME_ID = Math.random().toString(36).slice(2, 10);
  const MARK = "__streambert";
  const REPORT_MS = 1000;

  const post = (kind, data) => {
    try {
      window.top.postMessage({ [MARK]: 1, frame: FRAME_ID, kind, data }, "*");
    } catch {
      /* the shell may be gone */
    }
  };

  const relay = (message) => {
    for (const frame of document.querySelectorAll("iframe")) {
      try {
        if (frame.contentWindow) frame.contentWindow.postMessage(message, "*");
      } catch {
        /* a frame that is being replaced */
      }
    }
  };

  const videoState = (video) => ({
    currentTime: Number(video.currentTime) || 0,
    duration: Number.isFinite(video.duration) ? video.duration : 0,
    paused: !!video.paused,
    playbackRate: Number(video.playbackRate) > 0 ? video.playbackRate : 1,
    recentUserSeek: video.__sbLastSeek ? Date.now() - video.__sbLastSeek < 6000 : false,
    lastUserSeekTo: video.__sbLastSeekTo ?? null,
  });

  const collect = () => {
    const videos = [];
    const tracks = [];
    document.querySelectorAll("video").forEach((video, videoIndex) => {
      videos.push(videoState(video));
      const textTracks = video.textTracks || [];
      for (let index = 0; index < textTracks.length; index += 1) {
        const track = textTracks[index];
        if (track.kind !== "subtitles" && track.kind !== "captions") continue;
        tracks.push({
          key: `${FRAME_ID}:${videoIndex}:${index}`,
          label: track.label || track.language || "Subtitles",
          lang: track.language || "",
          kind: track.kind,
        });
      }
    });
    // DeVideoSrc exposes synchronous getters instead of a reachable <video>.
    const player = window.meinecloudPlayer;
    if (player && typeof player.getCurrentTime === "function") {
      try {
        videos.push({
          currentTime: Number(player.getCurrentTime()) || 0,
          duration: Number.isFinite(Number(player.getDuration())) ? Number(player.getDuration()) : 0,
          paused: !!(player.getPaused && player.getPaused()),
          playbackRate: 1,
          recentUserSeek: false,
          lastUserSeekTo: null,
        });
      } catch {
        /* the provider changed its API */
      }
    }
    return { videos, tracks };
  };

  const watched = new WeakSet();
  let reportTimer = null;

  const report = () => {
    try {
      post("state", collect());
    } catch {
      /* a detached document */
    }
  };

  const scheduleReport = () => {
    if (reportTimer) return;
    reportTimer = setTimeout(() => {
      reportTimer = null;
      report();
    }, REPORT_MS);
  };

  const watch = (video) => {
    if (watched.has(video)) return;
    watched.add(video);
    video.addEventListener("timeupdate", scheduleReport);
    video.addEventListener("play", report);
    video.addEventListener("pause", report);
    video.addEventListener("durationchange", report);
    video.addEventListener("ratechange", report);
    video.addEventListener("seeked", () => {
      video.__sbLastSeek = Date.now();
      video.__sbLastSeekTo = video.currentTime;
      report();
    });
  };

  const scan = () => {
    document.querySelectorAll("video").forEach(watch);
  };

  const applySeek = (seconds, relative) => {
    document.querySelectorAll("video").forEach((video) => {
      try {
        const target = relative ? video.currentTime + seconds : seconds;
        const max = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : target;
        video.currentTime = Math.max(0, Math.min(target, max));
      } catch {
        /* a stream that refuses to seek */
      }
    });
  };

  const applyCaptions = (enabled) => {
    document.querySelectorAll("video").forEach((video) => {
      for (const track of video.textTracks || []) {
        if (track.kind === "subtitles" || track.kind === "captions") {
          track.mode = enabled ? "showing" : "disabled";
        }
      }
    });
  };

  const applyCaptionSelect = (key) => {    const [frame, videoIndex, trackIndex] = String(key || "").split(":");
    if (frame !== FRAME_ID) return;
    const video = document.querySelectorAll("video")[Number(videoIndex)];
    const track = video?.textTracks?.[Number(trackIndex)];
    if (!track) return;
    for (const other of video.textTracks) {
      if (other !== track && (other.kind === "subtitles" || other.kind === "captions")) {
        other.mode = "disabled";
      }
    }
    track.mode = "showing";
  };

  const applyMedia = (action) => {
    document.querySelectorAll("video").forEach((video) => {
      try {
        if (action === "play") video.play();
        else if (action === "pause") video.pause();
        else if (action === "toggle") {
          if (video.paused) video.play();
          else video.pause();
        } else if (action === "forward") video.currentTime = Math.min(video.currentTime + 10, video.duration || Infinity);
        else if (action === "rewind") video.currentTime = Math.max(video.currentTime - 10, 0);
      } catch {
        /* a stream that refuses the command */
      }
    });
  };

  window.addEventListener("message", (event) => {
    const message = event.data;
    if (!message || typeof message !== "object" || message[MARK] !== 1 || !message.cmd) return;
    if (message.cmd !== "exec") relay(message);
    switch (message.cmd) {
      case "state":
        post("reply", { rid: message.rid, ...collect() });
        break;
      case "seek":
        applySeek(Number(message.seconds) || 0, !!message.relative);
        break;
      case "captions.set":
        applyCaptions(!!message.enabled);
        break;
      case "captions.select":
        applyCaptionSelect(message.key);
        break;
      case "media":
        applyMedia(message.action);
        break;
      case "exec": {
        let result = null;
        try {
          result = (0, eval)(message.code);
        } catch {
          result = null;
        }
        post("reply", { rid: message.rid, result: result === undefined ? null : result });
        break;
      }
      default:
        break;
    }
  });

  // Console messages reach the shell (the app's player reads a quality signal
  // from its own player page).
  const originalLog = console.log;
  console.log = (...args) => {
    try {
      post("console", {
        message: args.map((value) => (typeof value === "string" ? value : String(value))).join(" "),
        level: 1,
      });
    } catch {
      /* ignore */
    }
    originalLog.apply(console, args);
  };

  // ── Per-site tweaks ────────────────────────────────────────────────────────
  // The desktop strips a provider page down to its player with injected CSS
  // (src/ipc/siteTweaks.js). The same rules are applied here, in the guest's
  // own top frame.
  const onlyElementCss = (selector) => `
    html, body { overflow: hidden !important; background: #000 !important; }
    body * { visibility: hidden !important; }
    ${selector}, ${selector} * { visibility: visible !important; }
    ${selector} {
      position: fixed !important; inset: 0 !important;
      width: 100vw !important; height: 100vh !important;
      max-width: none !important; margin: 0 !important;
      z-index: 2147483647 !important; background: #000 !important;
      overflow: auto !important;
    }
  `;

  const hideCss = (...selectors) => `${selectors.join(",\n")} { display: none !important; }`;

  const SITE_RULES = [
    { hosts: ["on.kinohub.vip"], css: onlyElementCss("section.player_section") },
    {
      hosts: ["aether.ist"],
      css: hideCss(
        "div:has(> .top-content)",
        ".top-content",
        '[id="__overlayRouter::episodes"]',
        '[id="__overlayRouter::episodes"] + button',
        'a.tabbable[class*="cancelHover"]',
        'button.tabbable.p-2.rounded-full:has(> span.text-xl > svg[width="18"][height="18"])',
      ),
    },
    { hosts: ["vidnest.fun"], css: hideCss(".popup-selector", "#overlay-id") },
    { hosts: ["frembed.rest", "frembed.uno"], css: hideCss(".popup-selector") },
  ];

  const applySiteTweaks = () => {
    if (window.parent !== window.top) return;
    const host = String(location.hostname || "").toLowerCase();
    const rule = SITE_RULES.find((entry) =>
      entry.hosts.some((known) => host === known || host.endsWith(`.${known}`)),
    );
    if (!rule) return;
    try {
      const style = document.createElement("style");
      style.setAttribute("data-streambert-tweak", "1");
      style.textContent = rule.css;
      (document.head || document.documentElement).appendChild(style);
    } catch {
      /* a document that refuses the style */
    }
  };

  const start = () => {
    scan();
    report();
    applySiteTweaks();
    try {
      new MutationObserver(scan).observe(document.documentElement, {
        childList: true,
        subtree: true,
      });
    } catch {
      /* a document without an element to observe */
    }
    post("dom-ready", {});
    post("load", {});
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
})();
