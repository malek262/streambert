// ── IPC: Downloads ────────────────────────────────────────────────────────────
// Manages the download queue, runs the built-in downloader (or the optional
// external binary), tracks progress, and handles all download-related IPC.

const { app, ipcMain, shell, dialog, session } = require("electron");
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const https = require("https");
const http = require("http");
const os = require("os");
const { downloadStream } = require("./downloader");
const { getStreamMeta } = require("./player");

// ── Download store ────────────────────────────────────────────────────────────

let downloads = [];
let _downloadsFile = null;
const downloadsFile = () =>
  _downloadsFile ||
  (_downloadsFile = path.join(app.getPath("userData"), "downloads.json"));

// Track running built-in downloads by id
const activeControllers = new Map();

const formatBytes = (bytes) => {
  const value = Number(bytes) || 0;
  if (value >= 1e9) return `${(value / 1e9).toFixed(2)} GB`;
  if (value >= 1e6) return `${(value / 1e6).toFixed(1)} MB`;
  if (value >= 1e3) return `${(value / 1e3).toFixed(1)} KB`;
  return `${Math.round(value)} B`;
};

// eslint-disable-next-line no-control-regex -- stripping control characters is the point
const UNSAFE_FILENAME_CHARS = /[<>:"/\\|?*\x00-\x1f]/g;
const sanitizeName = (value) =>
  String(value ?? "")
    .replace(UNSAFE_FILENAME_CHARS, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);

/**
 * Where a title's files live: one folder per series and season, one for films.
 * A third episode of a season therefore lands beside the two already there.
 */
function mediaFolder(root, { mediaType, seriesName, season } = {}) {
  const base = String(root || "");
  if (!base) return base;
  if (mediaType === "tv") {
    const show = sanitizeName(seriesName) || "Series";
    return path.join(base, show, `Season ${String(season ?? 1).padStart(2, "0")}`);
  }
  return path.join(base, "Movies");
}

let _getMainWindow = () => null;

function sendProgress(update) {
  const mw = _getMainWindow();
  if (mw && !mw.isDestroyed()) {
    mw.webContents.send("download-progress", update);
  }
}

function loadDownloads() {
  try {
    const raw = fs.readFileSync(downloadsFile(), "utf8");
    const parsed = JSON.parse(raw);
    // Deduplicate: keep only the newest entry per (tmdbId, mediaType, season, episode)
    const seen = new Map();
    const sorted = [...parsed].sort(
      (a, b) =>
        (b.completedAt || b.startedAt || 0) -
        (a.completedAt || a.startedAt || 0),
    );
    for (const d of sorted) {
      const key =
        d.tmdbId && d.mediaType
          ? `${d.tmdbId}|${d.mediaType}|${d.season ?? ""}|${d.episode ?? ""}`
          : d.id;
      if (!seen.has(key)) seen.set(key, d);
    }
    downloads = [...seen.values()];
  } catch {
    downloads = [];
  }
}

function saveDownloads() {
  try {
    const toSave = downloads.filter(
      (d) =>
        d.status !== "downloading" &&
        d.status !== "paused" &&
        d.status !== "error" &&
        d.status !== "queued",
    );
    fs.writeFileSync(downloadsFile(), JSON.stringify(toSave, null, 2));
  } catch {}
}

function cleanupTempFiles(downloadPath) {
  if (!downloadPath) return;
  // `.part` files are resumable state for the built-in downloader and are kept
  // on purpose; only leftovers of the external binary are removed here.
  const TEMP_PATTERNS = [
    /\.part\.\d+$/,
    /\.part\.tmp$/,
    /\.tmp$/,
    /\.ytdl$/,
    /\.part-Frag\d+$/,
  ];
  try {
    const entries = fs.readdirSync(downloadPath);
    for (const entry of entries) {
      if (TEMP_PATTERNS.some((p) => p.test(entry))) {
        try {
          fs.unlinkSync(path.join(downloadPath, entry));
        } catch {}
      }
    }
  } catch {}
}

function killAllDownloads() {
  for (const [id, controller] of activeControllers.entries()) {
    try {
      controller.abort();
    } catch {}
    const idx = downloads.findIndex((d) => d.id === id);
    if (idx !== -1) {
      downloads[idx].status = "error";
      downloads[idx].lastMessage = "Cancelled on exit";
    }
    activeControllers.delete(id);
  }
  const folders = new Set(downloads.map((d) => d.downloadPath).filter(Boolean));
  for (const folder of folders) cleanupTempFiles(folder);
  saveDownloads();
}

// ── Subtitle file downloader ─────────────────────────────────────────────────

function downloadSubtitleFile(url, destPath) {
  return new Promise((resolve) => {
    try {
      const parsedUrl = new URL(url);
      if (parsedUrl.protocol === "file:") {
        try {
          fs.copyFileSync(decodeURIComponent(parsedUrl.pathname), destPath);
          resolve(true);
        } catch {
          resolve(false);
        }
        return;
      }
      const lib = parsedUrl.protocol === "https:" ? https : http;
      const req = lib.get(
        url,
        {
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:109.0) Gecko/20100101 Firefox/121.0",
            Referer: parsedUrl.origin,
            Accept: "*/*",
          },
        },
        (res) => {
          if (
            res.statusCode >= 300 &&
            res.statusCode < 400 &&
            res.headers.location
          ) {
            const loc = res.headers.location.startsWith("http")
              ? res.headers.location
              : parsedUrl.origin + res.headers.location;
            downloadSubtitleFile(loc, destPath).then(resolve);
            return;
          }
          if (res.statusCode !== 200) {
            res.resume();
            resolve(false);
            return;
          }
          const file = fs.createWriteStream(destPath);
          res.pipe(file);
          file.on("finish", () => {
            file.close();
            resolve(true);
          });
          file.on("error", () => {
            try {
              fs.unlinkSync(destPath);
            } catch {}
            resolve(false);
          });
          res.on("error", () => resolve(false));
        },
      );
      req.on("error", () => resolve(false));
      req.setTimeout(20000, () => {
        req.destroy();
        resolve(false);
      });
    } catch {
      resolve(false);
    }
  });
}

/**
 * Saves every subtitle next to the video as `<base>.<lang>[.n].<ext>`.
 * @returns {Promise<Array<{lang: string, path: string, file_id: any}>>}
 */
async function saveSubtitlesFor(entry) {
  if (!entry?.filePath || !entry.subtitles?.length) return [];
  const videoBase = entry.filePath.replace(/\.[^.]+$/, "");
  const langCounter = {};
  const KNOWN_SUB_EXTS = [".vtt", ".srt", ".ass", ".ssa", ".sub", ".idx"];
  const results = await Promise.all(
    entry.subtitles.map(({ url, lang, name: subName, file_id }) => {
      const urlClean = url.split("?")[0].split("#")[0];
      const urlExt = path.extname(urlClean).toLowerCase().replace(/[^a-z0-9.]/g, "");
      const nameExt = subName
        ? path.extname(subName).toLowerCase().replace(/[^a-z0-9.]/g, "")
        : "";
      const subExt = KNOWN_SUB_EXTS.includes(urlExt)
        ? urlExt
        : KNOWN_SUB_EXTS.includes(nameExt)
          ? nameExt
          : ".srt";
      const safeLang = (lang || "unknown").replace(/[^a-z0-9_-]/gi, "");
      const lIdx = langCounter[safeLang] ?? 0;
      langCounter[safeLang] = lIdx + 1;
      const suffix = lIdx > 0 ? `.${lIdx}` : "";
      const subDestPath = `${videoBase}.${safeLang}${suffix}${subExt}`;
      return downloadSubtitleFile(url, subDestPath).then((ok) =>
        ok ? { lang: lang || "unknown", path: subDestPath, file_id: file_id || null } : null,
      );
    }),
  );
  return results.filter(Boolean);
}

/** The resumable files one download leaves behind. */
function tempPathsFor(entry) {
  if (!entry?.downloadPath || !entry.baseName) return [];
  const base = path.join(entry.downloadPath, entry.baseName);
  return [`${base}.part`, `${base}.part.json`, `${base}.parts`];
}

function removeTempPaths(entry) {
  for (const candidate of tempPathsFor(entry)) {
    try {
      fs.rmSync(candidate, { recursive: true, force: true });
    } catch {}
  }
}

/**
 * One download, from the first request to the file on disk. Resolves when the
 * entry reached a final state, so a queue can await it.
 */
function beginDownload(entry, url, headers, { followRedirects = true } = {}) {
  const controller = new AbortController();
  activeControllers.set(entry.id, controller);
  const logPath = entry.logPath || path.join(os.tmpdir(), `streambert_dl_${entry.id}.log`);
  entry.logPath = logPath;
  const lines = [`url: ${url}`, `folder: ${entry.downloadPath}`, `name: ${entry.baseName}`];
  let lastSent = 0;
  const push = (force) => {
    const now = Date.now();
    if (!force && now - lastSent < 400) return;
    lastSent = now;
    sendProgress({
      id: entry.id,
      status: entry.status,
      progress: entry.progress,
      speed: entry.speed,
      size: entry.size,
      totalFragments: entry.totalFragments,
      completedFragments: entry.completedFragments,
      lastMessage: entry.lastMessage,
    });
  };

  return downloadStream({
    url,
    dir: entry.downloadPath,
    baseName: entry.baseName,
    headers,
    signal: controller.signal,
    concurrency: 8,
    followRedirects,
    log: (message) => {
      lines.push(message);
      entry.lastMessage = message;
      push(false);
    },
    onProgress: (state) => {
      entry.completedFragments = state.segmentsDone;
      entry.totalFragments = state.segmentsTotal;
      entry.progress = state.segmentsTotal
        ? Math.min(100, Math.round((state.segmentsDone / state.segmentsTotal) * 1000) / 10)
        : 0;
      entry.speed = `${formatBytes(state.speed)}/s`;
      entry.size =
        state.total > 0
          ? `${formatBytes(state.downloaded)} / ${formatBytes(state.total)}`
          : formatBytes(state.downloaded);
      entry.lastMessage =
        state.segmentsTotal > 1
          ? `Segment ${state.segmentsDone} of ${state.segmentsTotal}`
          : "Downloading\u2026";
      push(Boolean(state.done));
    },
  })
    .then(async (result) => {
      entry.filePath = result.filePath;
      entry.status = "completed";
      entry.completedAt = Date.now();
      entry.progress = 100;
      entry.speed = "";
      entry.size = formatBytes(result.bytes);
      entry.completedFragments = result.segments;
      entry.totalFragments = result.segments;
      entry.lastMessage = result.remuxed ? "Completed (remuxed to MP4)" : "Completed";
      entry.logPath = null;
      saveDownloads();
      sendProgress({
        id: entry.id,
        status: entry.status,
        progress: entry.progress,
        speed: "",
        size: entry.size,
        totalFragments: entry.totalFragments,
        completedFragments: entry.completedFragments,
        lastMessage: entry.lastMessage,
        filePath: entry.filePath,
        completedAt: entry.completedAt,
        logPath: null,
      });
      const subtitlePaths = await saveSubtitlesFor(entry);
      if (subtitlePaths.length) {
        entry.subtitlePaths = subtitlePaths;
        saveDownloads();
        sendProgress({ id: entry.id, subtitlePaths });
      }
    })
    .catch((error) => {
      entry.status = entry.paused ? "paused" : "error";
      entry.paused = false;
      entry.speed = "";
      entry.lastMessage = entry.status === "paused"
        ? "Paused"
        : error?.code === "cancelled"
          ? "Cancelled"
          : error?.message || "Download failed";
      lines.push(`error: ${error?.message || error}`);
      try {
        fs.writeFileSync(logPath, lines.join("\n"));
      } catch {}
      sendProgress({
        id: entry.id,
        status: entry.status,
        progress: entry.progress,
        speed: "",
        lastMessage: entry.lastMessage,
        logPath,
      });
      saveDownloads();
    })
    .finally(() => activeControllers.delete(entry.id));
}

// ── Season queue ──────────────────────────────────────────────────────────────
// One entry per episode, resolved and downloaded one after the other. A
// provider asked for two episodes at once answers with a challenge, and one
// download at a time keeps memory flat; the engine parallelises inside it.
//
// A job outlives the session: it can wait in the queue, start at a chosen
// time, and be started later by hand.

let seasonJobs = [];
let _jobsFile = null;
const jobsFile = () =>
  _jobsFile || (_jobsFile = path.join(app.getPath("userData"), "season-jobs.json"));

function loadJobs() {
  try {
    const parsed = JSON.parse(fs.readFileSync(jobsFile(), "utf8"));
    seasonJobs = Array.isArray(parsed) ? parsed : [];
  } catch {
    seasonJobs = [];
  }
  // Nothing survives a restart in flight: the entries of a running job are
  // not persisted, so the job waits in the queue again.
  for (const job of seasonJobs) {
    if (job.status === "running") {
      job.status = "queued";
      job.entryIds = [];
    }
  }
}

function saveJobs() {
  try {
    fs.writeFileSync(jobsFile(), JSON.stringify(seasonJobs, null, 2));
  } catch {
    // a read-only profile must not break the queue
  }
}

function notifyJobs() {
  const mw = _getMainWindow();
  if (mw && !mw.isDestroyed()) mw.webContents.send("season-jobs-changed");
}

let _resolvers = null;

function defaultResolvers() {
  if (_resolvers) return _resolvers;
  let embedwave = null;
  _resolvers = {
    arabic: (args) =>
      require("./arabicSources").resolveArabicSource(args, { report: () => {} }),
    embedwave: (args) => {
      if (!embedwave) {
        const { app } = require("electron");
        const { createCache } = require("./arabicCache");
        let dir = null;
        try {
          dir = app.getPath("userData");
        } catch {
          dir = null;
        }
        embedwave = require("./embedwave").createLayer({
          cache: createCache({ dir, namespace: "embedwave" }),
        });
      }
      return embedwave.resolve(args, { report: () => {} });
    },
  };
  return _resolvers;
}

/** The stream of one episode from one server, or why that server cannot serve it. */
async function resolveFromSource(job, source, episode) {
  const { args } = job;
  const resolve = defaultResolvers()[source.resolver];
  if (!resolve) return { ok: false, reason: "This server cannot be queued" };

  if (source.resolver === "arabic") {
    const res = await resolve({
      sourceId: source.sourceId,
      type: "tv",
      title: args.title,
      originalTitle: args.originalTitle,
      altTitles: args.altTitles,
      year: args.year,
      season: args.season,
      episode,
    });
    if (res?.needsPicker) {
      return { ok: false, reason: "The provider lists several titles for this show" };
    }
    if (!res?.ok || !res.url) return { ok: false, reason: res?.error || "No stream" };
    if (res.kind === "webview") {
      return { ok: false, reason: "This server hides its stream in a player page" };
    }
    return {
      ok: true,
      url: res.url,
      headers: res.headers || {},
      followRedirects: res.followRedirects !== false,
      subtitles: [],
    };
  }

  const res = await resolve({
    type: "tv",
    tmdbId: args.tmdbId,
    imdbId: args.imdbId,
    season: args.season,
    episode,
    audioLang: "original",
  });
  if (!res?.ok || !res.source?.url) return { ok: false, reason: res?.error || "No stream" };
  const stream = res.source;
  const audio = Array.isArray(stream.audio) ? stream.audio : [];
  if (args.originalAudioOnly && !audio.some((token) => token === "original" || token === "multi")) {
    return { ok: false, reason: "The audio is not the original one" };
  }
  const wanted = Number(args.quality) || 0;
  const qualities = Array.isArray(res.qualities) ? res.qualities : [];
  const pick = wanted
    ? qualities.find((item) => new RegExp(`\\b${wanted}p\\b`, "i").test(String(item?.label || "")))
    : null;
  const url = pick?.url || stream.url;
  const subtitles = args.subtitles
    ? (res.subtitles || [])
        .filter((sub) => !args.subtitleLang || sub.lang === args.subtitleLang)
        .map((sub) => ({ url: sub.url, lang: sub.lang, name: sub.label || null }))
    : [];
  return { ok: true, url, headers: stream.headers || {}, followRedirects: true, subtitles };
}

/**
 * An episode the chosen server cannot serve is looked for on the other
 * servers, in the order the queue was given, with the same options. Only an
 * episode no server can serve is reported as failed.
 */
async function resolveEpisode(job, episode) {
  const reasons = [];
  const sources = [
    { sourceId: job.sourceId, resolver: job.resolver },
    ...(job.fallbacks || []),
  ];
  for (const source of sources) {
    if (job.cancelled) break;
    let result;
    try {
      result = await resolveFromSource(job, source, episode);
    } catch (error) {
      result = { ok: false, reason: error?.message || "The server could not be reached" };
    }
    if (result.ok) return { ...result, sourceId: source.sourceId };
    reasons.push(`${source.sourceId}: ${result.reason}`);
  }
  return { ok: false, reason: reasons.join(" · ") || "No stream" };
}

async function runSeasonJob(job, items) {
  for (const item of items) {
    const entry = item.entry;
    if (job.cancelled) {
      entry.status = "error";
      entry.lastMessage = "Cancelled";
      saveDownloads();
      sendProgress({ id: entry.id, status: entry.status, lastMessage: entry.lastMessage });
      continue;
    }
    entry.status = "downloading";
    entry.lastMessage = "Resolving\u2026";
    entry.startedAt = Date.now();
    sendProgress({ id: entry.id, name: entry.name, status: entry.status, progress: 0, lastMessage: entry.lastMessage });

    let resolved;
    try {
      resolved = await resolveEpisode(job, item.episode);
    } catch (error) {
      resolved = { ok: false, reason: error?.message || "The server could not be reached" };
    }
    if (!resolved.ok) {
      entry.status = "error";
      entry.lastMessage = resolved.reason;
      saveDownloads();
      sendProgress({ id: entry.id, status: entry.status, progress: 0, lastMessage: entry.lastMessage });
      continue;
    }

    entry.m3u8Url = resolved.url;
    entry.sourceId = resolved.sourceId;
    entry.subtitles = resolved.subtitles;
    entry.requestHeaders = resolved.headers;
    entry.followRedirects = resolved.followRedirects;
    entry.lastMessage = "Starting\u2026";
    await beginDownload(entry, resolved.url, resolved.headers, {
      followRedirects: resolved.followRedirects,
    });
  }
  job.status = job.cancelled ? "cancelled" : "done";
  saveJobs();
  notifyJobs();
}

// ── IPC registration ──────────────────────────────────────────────────────────


// ── Path guard ───────────────────────────────────────────────────────────────
// `open-path`, `show-in-folder`, `file-exists` and `scan-directory` accepted
// any string from the renderer, which turns a renderer compromise into
// arbitrary filesystem probing. Paths are now confined to the directories the
// app manages: the download folder, userData and the OS temp folder.
const fsPath = require("fs");

function allowedRoots() {
  const { app } = require("electron");
  const roots = new Set();
  try {
    roots.add(fsPath.realpathSync(app.getPath("userData")));
  } catch {}
  try {
    roots.add(fsPath.realpathSync(app.getPath("downloads")));
  } catch {}
  try {
    roots.add(fsPath.realpathSync(os.tmpdir()));
  } catch {}
  // Every folder the app has already written a download into.
  for (const entry of downloads) {
    for (const candidate of [entry.rootPath, entry.downloadPath, entry.filePath]) {
      if (!candidate) continue;
      const folder = path.dirname(candidate);
      try {
        roots.add(fsPath.realpathSync(folder));
      } catch {}
    }
  }
  return [...roots];
}

/** Resolve a path and confirm it stays inside one of the allowed roots. */
function safePath(candidate) {
  if (typeof candidate !== "string" || !candidate) return null;
  if (candidate.includes("\u0000")) return null;
  let real;
  try {
    real = fsPath.realpathSync(candidate);
  } catch {
    // Non-existent paths can still be probed: resolve the parent instead.
    const parent = path.dirname(candidate);
    try {
      real = path.join(fsPath.realpathSync(parent), path.basename(candidate));
    } catch {
      return null;
    }
  }
  const roots = allowedRoots();
  const normalized = path.resolve(real);
  return roots.some(
    (root) => normalized === root || normalized.startsWith(root + path.sep),
  )
    ? normalized
    : null;
}

function register(getMainWindow, options = {}) {
  _getMainWindow = getMainWindow;
  // Tests inject their own resolvers; the app uses the real ones.
  if (options.resolvers) _resolvers = { ...defaultResolvers(), ...options.resolvers };

  // ── start download (built-in engine) ──────────────────────────────────────
  // No external binary: the engine downloads what the player resolved, with
  // the headers that request used, and validates every response.
  ipcMain.handle(
    "start-download",
    (
      _,
      {
        m3u8Url,
        name,
        downloadPath,
        mediaId,
        mediaType,
        seriesName,
        season,
        episode,
        posterPath,
        tmdbId,
        subtitles,
        headers: requestedHeaders,
        followRedirects,
      },
    ) => {
      try {
        if (!/^https?:\/\//i.test(String(m3u8Url || ""))) {
          return { ok: false, error: "Invalid stream URL" };
        }
        if (typeof downloadPath !== "string" || !downloadPath) {
          return { ok: false, error: "Missing download folder" };
        }
        try {
          if (!fs.statSync(downloadPath).isDirectory()) throw new Error("not a folder");
        } catch {
          return { ok: false, error: "The download folder is not available" };
        }
        const baseName = sanitizeName(name);
        if (!baseName) return { ok: false, error: "Missing file name" };

        const dir = mediaFolder(downloadPath, { mediaType, seriesName, season });
        try {
          fs.mkdirSync(dir, { recursive: true });
        } catch {
          return { ok: false, error: "The download folder could not be created" };
        }

        const id = crypto.randomUUID();
        const entry = {
          id,
          name,
          baseName,
          m3u8Url,
          downloadPath: dir,
          rootPath: downloadPath,
          filePath: null,
          status: "downloading",
          progress: 0,
          speed: "",
          size: "",
          totalFragments: 0,
          completedFragments: 0,
          lastMessage: "Starting\u2026",
          startedAt: Date.now(),
          completedAt: null,
          mediaId: mediaId || null,
          mediaType: mediaType || null,
          seriesName: seriesName || null,
          season: season || null,
          episode: episode || null,
          posterPath: posterPath || null,
          tmdbId: tmdbId || mediaId || null,
          subtitles: Array.isArray(subtitles) ? subtitles : [],
          subtitlePaths: [],
          logPath: null,
        };
        downloads.unshift(entry);
        saveDownloads();
        sendProgress({
          id,
          name,
          status: entry.status,
          progress: 0,
          lastMessage: entry.lastMessage,
        });

        // The renderer knows the headers a resolved stream needs; the session
        // hook knows the ones an intercepted request used. Both are replayed.
        const meta = getStreamMeta(m3u8Url) || {};
        const headers = {};
        entry.requestHeaders = null;
        if (meta.referer) headers.Referer = meta.referer;
        if (meta.origin) headers.Origin = meta.origin;
        if (meta.userAgent) headers["User-Agent"] = meta.userAgent;
        if (requestedHeaders && typeof requestedHeaders === "object") {
          for (const [key, value] of Object.entries(requestedHeaders)) {
            if (typeof value === "string" && value) headers[key] = value;
          }
        }

        entry.requestHeaders = headers;
        entry.followRedirects = followRedirects !== false;
        beginDownload(entry, m3u8Url, headers, {
          followRedirects: entry.followRedirects,
        });
        return { ok: true, id };
      } catch (e) {
        return { ok: false, error: e.message };
      }
    },
  );

  // ── season queue ───────────────────────────────────────────────────────────
  loadJobs();
  const running = new Map(); // job id → the entries it is working on

  const findJob = (id) => seasonJobs.find((job) => job.id === id) || null;

  const describeJob = (job) => {
    const entries = (job.entryIds || [])
      .map((id) => downloads.find((entry) => entry.id === id))
      .filter(Boolean);
    return {
      ...job,
      progress: {
        total: job.episodes.length,
        completed: entries.filter((entry) => entry.status === "completed").length,
        failed: entries.filter((entry) => entry.status === "error").length,
        active: entries.filter((entry) => entry.status === "downloading").length,
      },
      entries: entries.map((entry) => ({
        id: entry.id,
        episode: entry.episode,
        status: entry.status,
        size: entry.size,
        lastMessage: entry.lastMessage,
        filePath: entry.filePath,
        sourceId: entry.sourceId || null,
        subtitlePaths: entry.subtitlePaths || [],
      })),
    };
  };

  /** Validate a payload and return the job it describes. */
  const buildSeasonJob = (args = {}) => {
    const sourceId = String(args.sourceId || "").slice(0, 40);
    const resolver =
      args.resolver === "arabic" || args.resolver === "embedwave" ? args.resolver : null;
    if (!sourceId || !resolver) return { ok: false, error: "Unknown source" };
    const downloadPath = String(args.downloadPath || "");
    if (!downloadPath) return { ok: false, error: "Missing download folder" };
    try {
      if (!fs.statSync(downloadPath).isDirectory()) throw new Error("not a folder");
    } catch {
      return { ok: false, error: "The download folder is not available" };
    }
    const season = Number(args.season ?? 1);
    if (!Number.isInteger(season) || season < 0 || season > 100) {
      return { ok: false, error: "Unknown season" };
    }
    const episodes = [
      ...new Set((Array.isArray(args.episodes) ? args.episodes : []).map(Number)),
    ]
      .filter((n) => Number.isInteger(n) && n > 0 && n < 1000)
      .sort((a, b) => a - b);
    if (!episodes.length) return { ok: false, error: "No episodes selected" };

    const seriesName = sanitizeName(args.seriesName || args.title || "Series");
    const fallbacks = (Array.isArray(args.fallbacks) ? args.fallbacks : [])
      .map((item) => ({
        sourceId: String(item?.sourceId || "").slice(0, 40),
        resolver:
          item?.resolver === "arabic" || item?.resolver === "embedwave" ? item.resolver : null,
      }))
      .filter((item) => item.sourceId && item.resolver && item.sourceId !== sourceId)
      .slice(0, 8);
    const startAt = Number(args.startAt);
    return {
      ok: true,
      job: {
        id: crypto.randomUUID(),
        createdAt: Date.now(),
        status: "queued",
        startAt: Number.isFinite(startAt) && startAt > Date.now() ? startAt : null,
        missedNotified: false,
        cancelled: false,
        sourceId,
        resolver,
        fallbacks,
        seriesName,
        season,
        episodes,
        downloadPath,
        mediaId: args.mediaId || null,
        tmdbId: args.tmdbId || args.mediaId || null,
        posterPath: args.posterPath || null,
        entryIds: [],
        args: {
          sourceId,
          tmdbId: String(args.tmdbId ?? "").replace(/\D/g, "").slice(0, 12),
          imdbId: /^tt\d{6,10}$/.test(String(args.imdbId ?? "")) ? String(args.imdbId) : "",
          title: args.title || seriesName,
          originalTitle: args.originalTitle || args.title || seriesName,
          altTitles: Array.isArray(args.altTitles) ? args.altTitles.slice(0, 6) : [],
          year: args.year ?? null,
          season,
          quality: args.quality ?? null,
          subtitles: args.subtitles !== false,
          subtitleLang: args.subtitleLang || "ar",
          originalAudioOnly: args.originalAudioOnly !== false,
        },
      },
    };
  };

  /** Create the entries of a job and start working through them. */
  const launchSeasonJob = (job) => {
    if (running.has(job.id)) return { ok: true, ids: job.entryIds };
    const dir = mediaFolder(job.downloadPath, {
      mediaType: "tv",
      seriesName: job.seriesName,
      season: job.season,
    });
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch {
      return { ok: false, error: "The download folder could not be created" };
    }

    const items = [];
    const ids = [];
    for (const episode of job.episodes) {
      // An episode already on disk is not fetched twice.
      const done = downloads.find(
        (entry) =>
          entry.status === "completed" &&
          entry.mediaId === job.mediaId &&
          Number(entry.season) === Number(job.season) &&
          Number(entry.episode) === Number(episode),
      );
      if (done) {
        ids.push(done.id);
        continue;
      }
      const name = `${job.seriesName} S${String(job.season).padStart(2, "0")} E${String(episode).padStart(2, "0")}`;
      const entry = {
        id: crypto.randomUUID(),
        name,
        baseName: sanitizeName(name),
        m3u8Url: null,
        downloadPath: dir,
        rootPath: job.downloadPath,
        filePath: null,
        status: "queued",
        progress: 0,
        speed: "",
        size: "",
        totalFragments: 0,
        completedFragments: 0,
        lastMessage: "Queued",
        startedAt: Date.now(),
        completedAt: null,
        mediaId: job.mediaId || null,
        mediaType: "tv",
        seriesName: job.seriesName,
        season: job.season,
        episode,
        posterPath: job.posterPath || null,
        tmdbId: job.tmdbId || job.mediaId || null,
        subtitles: [],
        subtitlePaths: [],
        logPath: null,
        jobId: job.id,
      };
      downloads.unshift(entry);
      items.push({ episode, entry });
      ids.push(entry.id);
    }

    job.status = items.length ? "running" : "done";
    job.startAt = null;
    job.cancelled = false;
    job.entryIds = ids;
    saveJobs();
    saveDownloads();
    for (const { entry } of items) {
      sendProgress({
        id: entry.id,
        name: entry.name,
        status: "queued",
        progress: 0,
        lastMessage: "Queued",
      });
    }
    notifyJobs();
    if (!items.length) return { ok: true, ids };

    running.set(job.id, items);
    runSeasonJob(job, items)
      .catch(() => {})
      .finally(() => {
        running.delete(job.id);
        notifyJobs();
      });
    return { ok: true, ids };
  };

  ipcMain.handle("start-season-download", (_event, args = {}) => {
    try {
      const built = buildSeasonJob(args);
      if (!built.ok) return built;
      seasonJobs.unshift(built.job);
      saveJobs();
      notifyJobs();
      // A job can be parked in the queue, or told to start at a time.
      if (args.paused === true || built.job.startAt) {
        return { ok: true, id: built.job.id, ids: [] };
      }
      const launched = launchSeasonJob(built.job);
      if (!launched.ok) return launched;
      return { ok: true, id: built.job.id, ids: launched.ids };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  ipcMain.handle("start-season-job", (_event, { id } = {}) => {
    const job = findJob(id);
    if (!job) return { ok: false, error: "Unknown job" };
    return launchSeasonJob(job);
  });

  ipcMain.handle("schedule-season-job", (_event, { id, startAt } = {}) => {
    const job = findJob(id);
    if (!job) return { ok: false, error: "Unknown job" };
    const when = Number(startAt);
    if (!Number.isFinite(when) || when <= Date.now()) {
      return { ok: false, error: "Pick a time in the future" };
    }
    job.startAt = when;
    job.missedNotified = false;
    job.status = "queued";
    saveJobs();
    notifyJobs();
    return { ok: true };
  });

  ipcMain.handle("cancel-season-job", (_event, { id } = {}) => {
    const job = findJob(id);
    if (!job) return { ok: false, error: "Unknown job" };
    job.cancelled = true;
    job.startAt = null;
    if (job.status === "queued") {
      job.status = "cancelled";
      saveJobs();
      notifyJobs();
    }
    return { ok: true };
  });

  ipcMain.handle("remove-season-job", (_event, { id } = {}) => {
    const job = findJob(id);
    if (!job) return { ok: false, error: "Unknown job" };
    job.cancelled = true;
    seasonJobs = seasonJobs.filter((item) => item.id !== id);
    saveJobs();
    notifyJobs();
    return { ok: true };
  });

  ipcMain.handle("list-season-jobs", () => seasonJobs.map(describeJob));

  // A job that came due while the app was open starts; one whose time passed
  // while it was closed is reported instead, so nothing downloads behind the
  // viewer's back hours late.
  const tickJobs = () => {
    const now = Date.now();
    for (const job of seasonJobs) {
      if (job.status !== "queued" || !job.startAt) continue;
      if (now < job.startAt) continue;
      if (now - job.startAt < 90_000) {
        launchSeasonJob(job);
        continue;
      }
      if (job.missedNotified) continue;
      job.missedNotified = true;
      saveJobs();
      const mw = _getMainWindow();
      if (mw && !mw.isDestroyed()) {
        mw.webContents.send("season-job-missed", {
          id: job.id,
          title: job.seriesName,
          season: job.season,
          episodes: job.episodes.length,
        });
      }
    }
  };
  const jobTimer = setInterval(tickJobs, 30_000);
  if (typeof jobTimer.unref === "function") jobTimer.unref();
  tickJobs();

  ipcMain.handle("cancel-download", (_, { id }) => {
    const controller = activeControllers.get(id);
    if (!controller) return { ok: false, error: "not running" };
    controller.abort();
    return { ok: true };
  });

  // Pausing keeps the resumable state on disk; resuming continues from it.
  ipcMain.handle("pause-download", (_, { id } = {}) => {
    const entry = downloads.find((item) => item.id === id);
    const controller = activeControllers.get(id);
    if (!entry || !controller) return { ok: false, error: "not running" };
    entry.paused = true;
    controller.abort();
    return { ok: true };
  });

  ipcMain.handle("resume-download", (_, { id } = {}) => {
    const entry = downloads.find((item) => item.id === id);
    if (!entry || entry.status !== "paused") return { ok: false, error: "not paused" };
    if (!entry.m3u8Url || !entry.requestHeaders) {
      return { ok: false, error: "This download cannot be resumed" };
    }
    entry.status = "downloading";
    entry.lastMessage = "Resuming\u2026";
    entry.speed = "";
    saveDownloads();
    sendProgress({ id: entry.id, status: entry.status, lastMessage: entry.lastMessage });
    beginDownload(entry, entry.m3u8Url, entry.requestHeaders, {
      followRedirects: entry.followRedirects !== false,
    });
    return { ok: true };
  });

  ipcMain.handle("get-downloads", () => downloads);

  ipcMain.handle("delete-download", (_, { id, filePath }) => {
    try {
      const dlEntry = downloads.find((d) => d.id === id);
      if (activeControllers.has(id)) {
        try {
          activeControllers.get(id).abort();
        } catch {}
        activeControllers.delete(id);
      }
      if (filePath) {
        try {
          if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
        } catch {}
      }
      for (const sp of dlEntry?.subtitlePaths || []) {
        try {
          if (sp?.path && fs.existsSync(sp.path)) fs.unlinkSync(sp.path);
        } catch {}
      }
      if (dlEntry) removeTempPaths(dlEntry);
      const dlPath = dlEntry?.downloadPath;
      if (dlPath) cleanupTempFiles(dlPath);
      downloads = downloads.filter((d) => d.id !== id);
      saveDownloads();
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  ipcMain.handle("delete-all-downloads", async () => {
    try {
      let deleted = 0,
        errors = 0;
      for (const [id, controller] of activeControllers.entries()) {
        try {
          controller.abort();
        } catch {}
        activeControllers.delete(id);
      }
      for (const dl of downloads) {
        if (dl.filePath) {
          try {
            if (fs.existsSync(dl.filePath)) {
              fs.unlinkSync(dl.filePath);
              deleted++;
            }
          } catch {
            errors++;
          }
        }
        for (const sp of dl.subtitlePaths || []) {
          try {
            if (sp?.path && fs.existsSync(sp.path)) fs.unlinkSync(sp.path);
          } catch {}
        }
        removeTempPaths(dl);
      }
      downloads = [];
      saveDownloads();
      return { ok: true, deleted, errors };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  ipcMain.handle("get-downloads-size", async () => {
    let bytes = 0;
    await Promise.all(
      downloads.map(async (dl) => {
        if (!dl.filePath) return;
        try {
          const stat = await fs.promises.stat(dl.filePath);
          if (stat.isFile()) bytes += stat.size;
        } catch {}
      }),
    );
    return { bytes };
  });

  ipcMain.handle("show-in-folder", (_, filePath) => {
    const safe = safePath(filePath);
    if (!safe) return;
    if (fs.existsSync(safe)) shell.showItemInFolder(safe);
    else shell.openPath(path.dirname(safe));
  });

  ipcMain.handle("file-exists", (_, filePath) => {
    const safe = safePath(filePath);
    if (!safe) return false;
    try {
      return fs.existsSync(safe);
    } catch {
      return false;
    }
  });

  ipcMain.handle("pick-folder", async () => {
    const mw = getMainWindow();
    if (!mw) return null;
    const result = await dialog.showOpenDialog(mw, {
      properties: ["openDirectory"],
      title: "Select Folder",
    });
    return result.canceled ? null : result.filePaths[0];
  });

  ipcMain.handle("open-external", (_, url) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        shell.openExternal(url);
      }
    } catch {}
  });
  ipcMain.handle("open-path", (_, filePath) => {
    const safe = safePath(filePath);
    if (!safe) return;
    // If the path points to a file (e.g. an .asar archive or an executable),
    // open its containing folder instead so the OS file manager actually shows something
    try {
      const stat = fs.statSync(safe);
      if (stat.isDirectory()) {
        shell.openPath(safe);
      } else {
        shell.showItemInFolder(safe);
      }
    } catch {
      // Path doesn't exist or stat failed
      shell.openPath(safe);
    }
  });
  ipcMain.handle("get-install-path", () => {
    if (process.env.APPIMAGE) {
      return path.dirname(process.env.APPIMAGE);
    }

    if (app.isPackaged) {
      return path.dirname(process.execPath);
    }

    return app.getAppPath();
  });

  ipcMain.handle("scan-directory", (_, folderPath) => {
    try {
      const safe = safePath(folderPath);
      if (!safe || !fs.existsSync(safe)) return [];
      const VIDEO_EXTS = [
        ".mp4",
        ".mkv",
        ".webm",
        ".avi",
        ".mov",
        ".m4v",
        ".ts",
      ];
      const results = [];
      const scanDir = (dir, depth = 0) => {
        if (depth > 3) return;
        let entries;
        try {
          entries = fs.readdirSync(dir, { withFileTypes: true });
        } catch {
          return;
        }
        for (const entry of entries) {
          const fullPath = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            scanDir(fullPath, depth + 1);
          } else if (entry.isFile()) {
            const ext = path.extname(entry.name).toLowerCase();
            if (VIDEO_EXTS.includes(ext)) {
              let size = "";
              try {
                const bytes = fs.statSync(fullPath).size;
                size =
                  bytes > 1e9
                    ? (bytes / 1e9).toFixed(2) + " GB"
                    : bytes > 1e6
                      ? (bytes / 1e6).toFixed(1) + " MB"
                      : bytes > 1e3
                        ? (bytes / 1e3).toFixed(1) + " KB"
                        : bytes + " B";
              } catch {}
              results.push({
                filePath: fullPath,
                name: path.basename(entry.name, ext),
                size,
                ext,
              });
            }
          }
        }
      };
      scanDir(folderPath);
      return results;
    } catch {
      return [];
    }
  });

  ipcMain.handle("clear-app-cache", async () => {
    try {
      const sessions = [
        session.defaultSession,
        session.fromPartition("persist:player"),
        session.fromPartition("persist:trailer"),
      ];
      await Promise.all(sessions.map((s) => s.clearCache()));
      await Promise.all(
        sessions.map((s) =>
          s.clearStorageData({
            storages: ["shadercache", "serviceworkers", "cachestorage"],
          }),
        ),
      );
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  ipcMain.handle("clear-watch-data", async () => {
    try {
      const vs = session.fromPartition("persist:player");
      await vs.clearStorageData();
      await vs.clearCache();
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  ipcMain.handle("get-cache-size", async () => {
    try {
      const sessions = [
        session.defaultSession,
        session.fromPartition("persist:player"),
        session.fromPartition("persist:trailer"),
      ];
      const sizes = await Promise.all(sessions.map((s) => s.getCacheSize()));
      return { bytes: sizes.reduce((a, b) => a + b, 0) };
    } catch {
      return { bytes: 0 };
    }
  });

  ipcMain.handle("reset-app", async () => {
    try {
      const sessions = [
        session.defaultSession,
        session.fromPartition("persist:player"),
        session.fromPartition("persist:trailer"),
      ];
      await Promise.all(sessions.map((s) => s.clearStorageData()));
      await Promise.all(sessions.map((s) => s.clearCache()));
      const dlFile = downloadsFile();
      if (fs.existsSync(dlFile)) fs.unlinkSync(dlFile);
      downloads = [];
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });
}

module.exports = {
  register,
  loadDownloads,
  saveDownloads,
  killAllDownloads,
  getDownloads: () => downloads,
};
