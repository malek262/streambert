// ── IPC: Player launch, window controls, auto-updater ─────────────────────────

const { ipcMain, shell, app } = require("electron");
const { spawn, spawnSync } = require("child_process");
const path = require("path");
const fs = require("fs");
const https = require("https");
const http = require("http");
const os = require("os");
const crypto = require("crypto");

let _updateAbortController = null;

// ── Guest frame helpers (player webviews) ────────────────────────────────────
// The provider's <video> usually lives in a nested cross-origin iframe, so every
// player command has to be tried in every frame of the guest.

function guestFrames(wc) {
  const subtree = wc.mainFrame?.framesInSubtree;
  if (subtree?.length) return subtree;
  const frames = [];
  const collect = (frame) => {
    frames.push(frame);
    for (const child of frame.frames || []) collect(child);
  };
  if (wc.mainFrame) collect(wc.mainFrame);
  return frames;
}

async function runInGuestFrames(wc, js) {
  const results = [];
  for (const frame of guestFrames(wc)) {
    try {
      if (frame.isDestroyed?.() || frame.detached) continue;
      results.push(await frame.executeJavaScript(js));
    } catch {
      // a frame that is mid-navigation simply has nothing to say
    }
  }
  return results;
}

// ── Trusted release sources for the auto-updater ──────────────────────────────
// Same validation logic applies to every entry below, adding a new source
// means adding a row here, not a new code path.
//
// IMPORTANT: GitHub and Codeberg use completely different asset URL structures:
//   GitHub:   https://github.com/<owner>/<repo>/releases/download/<tag>/<file>
//   Codeberg: https://codeberg.org/attachments/<uuid>
//             (Gitea stores release attachments under /attachments/, not under the repo path)
const TRUSTED_UPDATE_SOURCES = [
  {
    id: "github",
    origin: "https://github.com",
    // Must match the full repo path so an attacker can't use
    // a different repo on github.com to serve a malicious binary.
    pathPrefix: "/truelockmc/streambert/releases/download/",
    redirectHosts: [
      "github.com",
      "objects.githubusercontent.com",
      "release-assets.githubusercontent.com",
    ],
  },
  {
    id: "codeberg",
    origin: "https://codeberg.org",
    // Codeberg (Gitea) release assets are served from /attachments/<uuid>.
    // The UUID is random and unguessable.
    pathPrefix: "/attachments/",
    redirectHosts: ["codeberg.org"],
  },
];

// Returns the matching trusted source for a parsed URL, or null.
function findTrustedUpdateSource(parsedUrl) {
  return (
    TRUSTED_UPDATE_SOURCES.find(
      (s) =>
        parsedUrl.origin === s.origin &&
        parsedUrl.pathname.startsWith(s.pathPrefix),
    ) || null
  );
}

// ── Stream metadata (Referer / UA) remembered per captured m3u8 URL ──────────
// The session hook in index.js records these so "open in external player" can
// send the same headers the embedded player used. Capped to avoid unbounded growth.
const binCache = new Map(); // bare binary name -> resolved path | null
const streamMeta = new Map(); // url -> { referer, origin, userAgent }
const STREAM_META_MAX = 50;
// Header values end up in player command lines / config: strip control chars
// (no header or option injection via CR/LF) and cap the length.
// eslint-disable-next-line no-control-regex -- control characters are the point
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;
const cleanHeader = (v, max = 4096) =>
  typeof v === "string" ? v.replace(CONTROL_CHARS, "").slice(0, max) : "";

function hasStreamMeta(url) {
  return streamMeta.has(url);
}

/** The headers the embedded player used for a captured stream URL. */
function getStreamMeta(url) {
  return streamMeta.get(url) || null;
}

function rememberStreamMeta(url, meta = {}) {
  if (typeof url !== "string" || !url) return;
  if (!streamMeta.has(url) && streamMeta.size >= STREAM_META_MAX) {
    streamMeta.delete(streamMeta.keys().next().value);
  }
  const web = (v) => (/^https?:\/\//i.test(v) ? v : "");
  streamMeta.set(url, {
    referer: web(cleanHeader(meta.referer, 2048)),
    origin: web(cleanHeader(meta.origin, 512)),
    userAgent: cleanHeader(meta.userAgent, 512),
  });
}

const isHttpUrl = (u) => {
  try {
    const p = new URL(u);
    return p.protocol === "http:" || p.protocol === "https:";
  } catch {
    return false;
  }
};


// ── Update integrity ─────────────────────────────────────────────────────────
// Assets were downloaded from an allowlisted origin and then executed without
// any verification. A SHA-256 manifest published next to the asset (the
// GitHub/Codeberg convention is `<asset>.sha256`) is now required when it
// exists and compared before anything is installed. Downloads also go to a
// private, unpredictable directory instead of a predictable /tmp name.
function fetchChecksum(url, redirectHosts, depth = 0) {
  return new Promise((resolve) => {
    if (depth > 3) return resolve(null);
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return resolve(null);
    }
    if (!redirectHosts.includes(parsed.hostname)) return resolve(null);
    const lib = parsed.protocol === "https:" ? https : null;
    if (!lib) return resolve(null);
    const req = lib.get(
      url,
      { headers: { "User-Agent": "Streambert-AutoUpdater" } },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          const next = res.headers.location.startsWith("http")
            ? res.headers.location
            : new URL(res.headers.location, url).toString();
          return resolve(fetchChecksum(next, redirectHosts, depth + 1));
        }
        if (res.statusCode !== 200) {
          res.resume();
          return resolve(null);
        }
        const chunks = [];
        let size = 0;
        res.on("data", (chunk) => {
          size += chunk.length;
          if (size > 64 * 1024) {
            res.destroy();
            resolve(null);
          } else {
            chunks.push(chunk);
          }
        });
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          const match = /\b([a-f0-9]{64})\b/i.exec(text);
          resolve(match ? match[1].toLowerCase() : null);
        });
        res.on("error", () => resolve(null));
      },
    );
    req.on("error", () => resolve(null));
  });
}

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
    stream.on("error", reject);
  });
}

/** Private, unpredictable download directory (no predictable /tmp names). */
function makeUpdateDir() {
  const base = path.join(app.getPath("userData"), "updates");
  fs.mkdirSync(base, { recursive: true, mode: 0o700 });
  return fs.mkdtempSync(path.join(base, "dl-"));
}

function register(getMainWindow, { writeSecretMigration }) {
  // ── Open file at specific timestamp in mpv / VLC ─────────────────────────

  // Extensions considered safe to pass to an external media player.
  // This also gates the shell.openPath fallback.
  const ALLOWED_MEDIA_EXTENSIONS = new Set([
    ".mp4",
    ".mkv",
    ".avi",
    ".mov",
    ".webm",
    ".m4v",
    ".ts",
    ".m2ts",
    ".m3u8",
  ]);

  const ALLOWED_SUBTITLE_EXTENSIONS = new Set([
    ".srt",
    ".ass",
    ".ssa",
    ".vtt",
    ".sub",
    ".idx",
    ".sup",
  ]);

  // Validate a path: must have an allowed extension and must resolve to a
  // real absolute path (prevents path-traversal tricks like "../../bin/sh").
  const validateMediaPath = (p, allowedExts) => {
    if (typeof p !== "string" || !p) return null;
    const ext = path.extname(p).toLowerCase();
    if (!allowedExts.has(ext)) return null;
    try {
      // fs.realpathSync throws if the file doesn't exist
      const real = fs.realpathSync(p);
      // Re-check extension after resolving symlinks
      if (!allowedExts.has(path.extname(real).toLowerCase())) return null;
      return real;
    } catch {
      return null;
    }
  };

  ipcMain.handle(
    "open-path-at-time",
    (_, { filePath, seconds, subtitlePaths }) => {
      // ── Validate filePath ─────────────────────────────────────────────────
      const safeFilePath = validateMediaPath(
        filePath,
        ALLOWED_MEDIA_EXTENSIONS,
      );
      if (!safeFilePath) return; // silently drop invalid paths

      const sec = Math.floor(seconds || 0);
      const platform = process.platform;

      const resolveBin = (bin) => {
        if (path.isAbsolute(bin)) return fs.existsSync(bin) ? bin : null;
        const whichCmd = platform === "win32" ? "where" : "which";
        try {
          const result = spawnSync(whichCmd, [bin], { encoding: "utf8" });
          if (result.status === 0 && result.stdout.trim()) {
            return result.stdout.trim().split("\n")[0].trim();
          }
        } catch {}
        return null;
      };

      const tryLaunch = (bin, args) => {
        const resolved = resolveBin(bin);
        if (!resolved) return false;
        try {
          spawn(resolved, args, { detached: true, stdio: "ignore" }).unref();
          return true;
        } catch {
          return false;
        }
      };

      const vlcPaths =
        platform === "win32"
          ? [
              "C:\\Program Files\\VideoLAN\\VLC\\vlc.exe",
              "C:\\Program Files (x86)\\VideoLAN\\VLC\\vlc.exe",
              "vlc",
            ]
          : platform === "darwin"
            ? ["/Applications/VLC.app/Contents/MacOS/VLC", "vlc"]
            : ["/usr/bin/vlc", "/usr/local/bin/vlc", "/snap/bin/vlc", "vlc"];

      const mpvPaths =
        platform === "win32"
          ? ["mpv", "C:\\Program Files\\mpv\\mpv.exe"]
          : platform === "darwin"
            ? ["/opt/homebrew/bin/mpv", "/usr/local/bin/mpv", "mpv"]
            : ["/usr/bin/mpv", "/usr/local/bin/mpv", "/snap/bin/mpv", "mpv"];

      // ── Validate subtitle paths ───────────────────────────────────────────
      // Each subtitle path is independently validated.
      const subFilePaths = Array.isArray(subtitlePaths)
        ? subtitlePaths
            .map((sp) => (typeof sp === "string" ? sp : sp?.path))
            .map((sp) => validateMediaPath(sp, ALLOWED_SUBTITLE_EXTENSIONS))
            .filter(Boolean)
        : [];
      const mpvSubArgs = subFilePaths.map((p) => `--sub-file=${p}`);
      const vlcSubArgs =
        subFilePaths.length > 0 ? [`--sub-file=${subFilePaths[0]}`] : [];

      if (sec > 0) {
        for (const mpv of mpvPaths) {
          if (tryLaunch(mpv, [`--start=${sec}`, ...mpvSubArgs, safeFilePath]))
            return;
        }
        for (const vlc of vlcPaths) {
          if (
            tryLaunch(vlc, [`--start-time=${sec}`, ...vlcSubArgs, safeFilePath])
          )
            return;
        }
      } else if (mpvSubArgs.length > 0) {
        for (const mpv of mpvPaths) {
          if (tryLaunch(mpv, [...mpvSubArgs, safeFilePath])) return;
        }
        for (const vlc of vlcPaths) {
          if (tryLaunch(vlc, [...vlcSubArgs, safeFilePath])) return;
        }
      }
      shell.openPath(safeFilePath);
    },
  );

  // ── Open a live stream URL (m3u8) in an external player (mpv / VLC) ────────
  ipcMain.handle("open-stream-external", async (_, { url, title, subtitles } = {}) => {
    if (!isHttpUrl(url)) return { ok: false, error: "Invalid stream URL" };

    const platform = process.platform;
    const meta = streamMeta.get(url) || {};
    const safeTitle =
      typeof title === "string" ? title.replace(/[\r\n]/g, " ").slice(0, 200) : "";
    const subUrls = (Array.isArray(subtitles) ? subtitles : [])
      .map((s) => (typeof s === "string" ? s : s?.url))
      .filter(isHttpUrl);

    const resolveBin = (bin) => {
      if (path.isAbsolute(bin)) return fs.existsSync(bin) ? bin : null;
      if (binCache.has(bin)) return binCache.get(bin);
      try {
        const r = spawnSync(platform === "win32" ? "where" : "which", [bin], {
          encoding: "utf8",
        });
        if (r.status === 0 && r.stdout.trim()) {
          const found = r.stdout.trim().split(/\r?\n/)[0].trim();
          binCache.set(bin, found);
          return found;
        }
      } catch {}
      return null;
    };
    // Launch and wait for a short time.
    // The player's output goes to a log FILE (not a pipe) so it is fully
    // independent of this app: quitting Streambert will not close the player
    const tryLaunch = (bin, args) => {
      const resolved = resolveBin(bin);
      if (!resolved) return Promise.resolve(null);
      return new Promise((resolve) => {
        const logPath = path.join(
          os.tmpdir(),
          `streambert_player_${process.pid}_${Date.now()}.log`,
        );
        let fd = null;
        let done = false;
        const finish = (v) => {
          if (done) return;
          done = true;
          resolve(v);
        };
        const closeFd = () => {
          if (fd !== null) {
            try {
              fs.closeSync(fd);
            } catch {}
            fd = null;
          }
        };
        const removeLog = () => {
          try {
            fs.unlinkSync(logPath);
          } catch {}
        };
        try {
          fd = fs.openSync(logPath, "a", 0o600);
          const child = spawn(resolved, args, {
            detached: true,
            stdio: ["ignore", fd, fd],
            windowsHide: false,
          });
          child.on("error", () => {
            closeFd();
            removeLog();
            finish(null);
          });
          child.on("exit", (code, signal) => {
            closeFd();
            let text = "";
            try {
              text = fs.readFileSync(logPath, "utf8").slice(-4000);
            } catch {}
            removeLog();
            const lines = text
              .split(/\r?\n/)
              .map((l) => l.trim())
              .filter(Boolean);
            const key = [...lines]
              .reverse()
              .find((l) =>
                /error|failed|forbidden|denied|unable|invalid|unknown option/i.test(l),
              );
            const tail = lines.slice(-3).join(" | ");
            const detail = key && !tail.includes(key) ? `${key} | ${tail}` : tail;
            // After the startup window this only cleans up; finish() is a no-op
            finish({
              failed: true,
              error: `${detail || "No output"} (exit ${code ?? signal})`.slice(0, 400),
            });
          });
          setTimeout(() => {
            if (done) return;
            closeFd(); // the child keeps its own copy of the descriptor
            child.unref();
            finish({ failed: false });
          }, 2500);
        } catch {
          closeFd();
          removeLog();
          finish(null);
        }
      });
    };

    const mpvPaths =
      platform === "win32"
        ? ["mpv", "C:\\Program Files\\mpv\\mpv.exe"]
        : platform === "darwin"
          ? ["/opt/homebrew/bin/mpv", "/usr/local/bin/mpv", "mpv"]
          : ["/usr/bin/mpv", "/usr/local/bin/mpv", "/snap/bin/mpv", "mpv"];
    const vlcPaths =
      platform === "win32"
        ? [
            "C:\\Program Files\\VideoLAN\\VLC\\vlc.exe",
            "C:\\Program Files (x86)\\VideoLAN\\VLC\\vlc.exe",
            "vlc",
          ]
        : platform === "darwin"
          ? ["/Applications/VLC.app/Contents/MacOS/VLC", "vlc"]
          : ["/usr/bin/vlc", "/usr/local/bin/vlc", "/snap/bin/vlc", "vlc"];

    const mpvArgs = ["--ytdl=no", "--msg-level=all=warn"];
    if (meta.referer) mpvArgs.push(`--referrer=${meta.referer}`);
    if (meta.userAgent) mpvArgs.push(`--user-agent=${meta.userAgent}`);
    if (meta.origin) mpvArgs.push(`--http-header-fields=Origin: ${meta.origin}`);
    if (safeTitle) mpvArgs.push(`--force-media-title=${safeTitle}`);
    subUrls.forEach((u) => mpvArgs.push(`--sub-file=${u}`));
    mpvArgs.push("--", url);

    // VLC cannot load remote subtitle files via CLI, so subtitles are skipped.
    const vlcArgs = [];
    if (meta.referer) vlcArgs.push(`--http-referrer=${meta.referer}`);
    if (meta.userAgent) vlcArgs.push(`--http-user-agent=${meta.userAgent}`);
    if (safeTitle) vlcArgs.push(`--meta-title=${safeTitle}`);
    vlcArgs.push(url);

    let lastError = null;
    for (const bin of mpvPaths) {
      const r = await tryLaunch(bin, mpvArgs);
      if (!r) continue;
      if (!r.failed) return { ok: true, player: "mpv" };
      lastError = r.error;
      break; // mpv exists but failed; the same stream would fail in VLC too
    }
    if (!lastError) {
      for (const bin of vlcPaths) {
        const r = await tryLaunch(bin, vlcArgs);
        if (!r) continue;
        if (!r.failed) return { ok: true, player: "vlc" };
        lastError = r.error;
        break;
      }
    }
    if (lastError) {
      const sent = [
        meta.referer && "Referer",
        meta.origin && "Origin",
        meta.userAgent && "User-Agent",
      ].filter(Boolean);
      return {
        ok: false,
        error: `${lastError} [sent: ${sent.join(", ") || "no captured headers"}]`,
      };
    }
    return {
      ok: false,
      error: "No external player found. Install mpv or VLC and try again.",
    };
  });

  // ── Window controls (custom Windows titlebar) ─────────────────────────────
  ipcMain.handle("window-minimize", () => {
    const mw = getMainWindow();
    if (mw && !mw.isDestroyed()) mw.minimize();
  });

  ipcMain.handle("window-toggle-maximize", () => {
    const mw = getMainWindow();
    if (!mw || mw.isDestroyed()) return;
    if (mw.isMaximized()) mw.unmaximize();
    else mw.maximize();
  });

  ipcMain.handle("window-close", () => {
    const mw = getMainWindow();
    if (mw && !mw.isDestroyed()) mw.close();
  });

  ipcMain.handle("window-is-maximized", () => {
    const mw = getMainWindow();
    return mw ? mw.isMaximized() : false;
  });

  // Push maximize state to the renderer so WindowTitlebar doesn't need to poll
  const pushMaximized = (v) => {
    const mw = getMainWindow();
    if (mw && !mw.isDestroyed()) mw.webContents.send("window-maximized", v);
  };
  const mwForEvents = getMainWindow();
  if (mwForEvents) {
    mwForEvents.on("maximize", () => pushMaximized(true));
    mwForEvents.on("unmaximize", () => pushMaximized(false));
    mwForEvents.on("enter-full-screen", () => pushMaximized(true));
    mwForEvents.on("leave-full-screen", () => pushMaximized(false));
  }

  ipcMain.handle("quit-app", () => {
    const mw = getMainWindow();
    if (mw && !mw.isDestroyed()) mw.close();
  });

  ipcMain.handle("get-platform", () => process.platform);

  // ── Get video duration via ffprobe ────────────────────────────────────────
  ipcMain.handle("get-video-duration", async (_, filePath) => {
    if (!filePath) return { ok: false };
    const platform = process.platform;

    // Probe paths for ffprobe
    const probePaths =
      platform === "win32"
        ? ["ffprobe", "C:\\ffmpeg\\bin\\ffprobe.exe"]
        : platform === "darwin"
          ? ["/opt/homebrew/bin/ffprobe", "/usr/local/bin/ffprobe", "ffprobe"]
          : ["/usr/bin/ffprobe", "/usr/local/bin/ffprobe", "ffprobe"];

    for (const probe of probePaths) {
      try {
        const result = spawnSync(
          probe,
          [
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            filePath,
          ],
          { encoding: "utf8", timeout: 8000 },
        );
        if (result.status === 0) {
          const secs = parseFloat(result.stdout.trim());
          if (!isNaN(secs) && secs > 0) return { ok: true, duration: secs };
        }
      } catch {}
    }

    // Fallback: try ffmpeg -i and parse Duration line
    const ffmpegPaths =
      platform === "win32"
        ? ["ffmpeg", "C:\\ffmpeg\\bin\\ffmpeg.exe"]
        : platform === "darwin"
          ? ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "ffmpeg"]
          : ["/usr/bin/ffmpeg", "/usr/local/bin/ffmpeg", "ffmpeg"];

    for (const ff of ffmpegPaths) {
      try {
        const r = spawnSync(ff, ["-i", filePath], {
          encoding: "utf8",
          timeout: 8000,
        });
        const combined = (r.stdout || "") + (r.stderr || "");
        const m = combined.match(/Duration:\s*(\d+):(\d+):([\d.]+)/);
        if (m) {
          const secs =
            parseInt(m[1]) * 3600 + parseInt(m[2]) * 60 + parseFloat(m[3]);
          if (secs > 0) return { ok: true, duration: secs };
        }
      } catch {}
    }

    return { ok: false };
  });

  // ── Auto-updater ──────────────────────────────────────────────────────────
  ipcMain.handle("detect-update-format", () => {
    if (process.platform === "win32") return "exe";
    if (process.platform === "darwin") return "dmg";
    if (process.platform === "linux") {
      if (process.env.APPIMAGE) return "appimage";
      const isArch =
        spawnSync("which", ["pacman"], { encoding: "utf8" }).status === 0;
      return isArch ? "pacman" : "deb";
    }
    return null;
  });

  ipcMain.handle("download-and-install-update", async (_, { url, format }) => {
    try {
      const ALLOWED_FORMATS = [
        "exe",
        "deb",
        "pacman",
        "dmg",
        "dmg_arm64",
        "appimage",
      ];
      if (!ALLOWED_FORMATS.includes(format)) {
        return { ok: false, error: "Invalid format" };
      }

      let parsed;
      try {
        parsed = new URL(url);
      } catch {
        return { ok: false, error: "Invalid URL" };
      }

      // Same check for every trusted source (GitHub, Codeberg, ...)
      // see TRUSTED_UPDATE_SOURCES above.
      const trustedSource = findTrustedUpdateSource(parsed);
      if (!trustedSource) {
        return { ok: false, error: "Unauthorized update source" };
      }
      const ALLOWED_REDIRECT_HOSTS = trustedSource.redirectHosts;

      _updateAbortController = new AbortController();
      const { signal } = _updateAbortController;

      const ext =
        format === "exe"
          ? ".exe"
          : format === "deb"
            ? ".deb"
            : format === "pacman"
              ? ".pacman"
              : format === "dmg"
                ? ".dmg"
                : ".AppImage";
      // A predictable path in a world-writable directory lets any local user
      // pre-create or symlink the file the installer then executes.
      const updateDir = makeUpdateDir();
      const destPath = path.join(updateDir, `streambert-update${ext}`);

      await new Promise((resolve, reject) => {
        if (signal.aborted) return reject(new Error("Cancelled"));

        const doRequest = (reqUrl, redirectDepth = 0) => {
          // Guard against infinite redirect loops.
          if (redirectDepth > 5) {
            return reject(new Error("Too many redirects"));
          }
          let reqParsed;
          try {
            reqParsed = new URL(reqUrl);
          } catch {
            return reject(new Error("Invalid redirect URL"));
          }
          if (!ALLOWED_REDIRECT_HOSTS.includes(reqParsed.hostname)) {
            return reject(
              new Error(`Untrusted redirect host: ${reqParsed.hostname}`),
            );
          }

          if (!reqUrl.startsWith("https")) {
            return reject(new Error("Update downloads must use HTTPS"));
          }
          const lib = https;
          const req = lib.get(
            reqUrl,
            {
              headers: {
                "User-Agent": "Streambert-AutoUpdater",
                Accept: "application/octet-stream",
              },
            },
            (res) => {
              if (
                res.statusCode >= 300 &&
                res.statusCode < 400 &&
                res.headers.location
              ) {
                res.resume();
                const next = res.headers.location.startsWith("http")
                  ? res.headers.location
                  : new URL(res.headers.location, reqUrl).toString();
                doRequest(next, redirectDepth + 1);
                return;
              }
              if (res.statusCode !== 200) {
                res.resume();
                return reject(new Error(`HTTP ${res.statusCode}`));
              }

              const total = parseInt(res.headers["content-length"] || "0", 10);
              let downloaded = 0;
              const file = fs.createWriteStream(destPath, { mode: 0o600 });

              res.on("data", (chunk) => {
                if (signal.aborted) {
                  req.destroy();
                  file.destroy();
                  reject(new Error("Cancelled"));
                  return;
                }
                downloaded += chunk.length;
                file.write(chunk);
                const percent =
                  total > 0 ? Math.round((downloaded / total) * 100) : 0;
                const mb = (downloaded / 1e6).toFixed(1);
                const totalMb =
                  total > 0 ? `/ ${(total / 1e6).toFixed(1)} MB` : "";
                const mw = getMainWindow();
                if (mw && !mw.isDestroyed()) {
                  mw.webContents.send("update-progress", {
                    percent,
                    label: `Downloading… ${mb} MB ${totalMb}`,
                  });
                }
              });
              res.on("end", () => {
                file.end();
                file.on("finish", resolve);
                file.on("error", reject);
              });
              res.on("error", reject);
              req.on("error", reject);
            },
          );
          req.on("error", reject);
        };

        doRequest(url);
      });

      if (signal.aborted) return { ok: false, error: "Cancelled" };

      // ── Integrity ──────────────────────────────────────────────────────────
      // `<asset>.sha256` is optional: when the release publishes it, a mismatch
      // aborts the install; when it does not, the download is still confined to
      // a private directory and an allowlisted origin.
      const expected = await fetchChecksum(`${url}.sha256`, ALLOWED_REDIRECT_HOSTS);
      if (expected) {
        const actual = await sha256File(destPath);
        if (actual !== expected) {
          try {
            fs.unlinkSync(destPath);
          } catch {}
          return {
            ok: false,
            error: "Checksum mismatch: the downloaded update was discarded",
          };
        }
      }

      // ── Helper: send "Installing…" to renderer ──────────────────────────────
      const sendInstalling = () => {
        const mw = getMainWindow();
        if (mw && !mw.isDestroyed()) {
          mw.webContents.send("update-progress", {
            percent: 100,
            label: "Installing…",
          });
        }
      };

      if (format === "appimage") {
        sendInstalling();
        fs.chmodSync(destPath, 0o755);
        const currentAppImage = process.env.APPIMAGE;
        if (currentAppImage) {
          // The replacement script used to live at a predictable path in
          // /tmp, where any local user could pre-create or symlink it. It is
          // written into the private update directory with O_EXCL and 0700.
          const scriptPath = path.join(updateDir, "replace-appimage.sh");
          const pid = process.pid;
          const target = currentAppImage;
          const scriptContent =
            [
              "#!/bin/sh",
              `while kill -0 ${pid} 2>/dev/null; do sleep 0.2; done`,
              `mv -f "${destPath}" "${target}"`,
              `chmod +x "${target}"`,
              `"${target}" &`,
            ].join("\n") + "\n";
          const fd = fs.openSync(scriptPath, "wx", 0o700);
          try {
            fs.writeFileSync(fd, scriptContent);
          } finally {
            fs.closeSync(fd);
          }
          spawn("sh", [scriptPath], {
            detached: true,
            stdio: "ignore",
          }).unref();
        } else {
          spawn(destPath, [], { detached: true, stdio: "ignore" }).unref();
        }
        writeSecretMigration();
        app.exit(0);
      } else if (format === "pacman") {
        sendInstalling();
        // Give the renderer a moment to process the IPC message and show
        // "Installing…" before spawnSync blocks the main thread
        await new Promise((r) => setTimeout(r, 150));
        fs.chmodSync(destPath, 0o644);
        const pacmanLaunchers = [
          { bin: "pkexec", args: ["pacman", "-U", "--noconfirm", destPath] },
          { bin: "pamac-installer", args: [destPath] },
        ];
        let launched = false;
        for (const { bin, args } of pacmanLaunchers) {
          try {
            const which = spawnSync("which", [bin], { encoding: "utf8" });
            if (which.status !== 0) continue;
            // spawnSync, to wait for pacman to finish before relaunching
            const result = spawnSync(bin, args, { stdio: "inherit" });
            if (result.status === 0) {
              launched = true;
              break;
            }
          } catch {
            continue;
          }
        }
        if (launched) {
          writeSecretMigration();
          app.relaunch();
          app.exit(0);
        } else {
          shell.openPath(destPath);
        }
      } else if (format === "deb") {
        sendInstalling();
        await new Promise((r) => setTimeout(r, 150));
        fs.chmodSync(destPath, 0o644);
        const debLaunchers = [
          { bin: "pkexec", args: ["dpkg", "-i", destPath] },
          { bin: "pkexec", args: ["apt", "install", "-y", destPath] },
          { bin: "gdebi-gtk", args: [destPath] },
          { bin: "pkexec", args: ["gdebi", "-n", destPath] },
        ];
        let launched = false;
        for (const { bin, args } of debLaunchers) {
          try {
            const which = spawnSync(
              process.platform === "win32" ? "where" : "which",
              [bin],
              { encoding: "utf8" },
            );
            if (which.status !== 0) continue;
            // spawnSync, to wait for dpkg to finish before relaunching
            const result = spawnSync(bin, args, { stdio: "inherit" });
            if (result.status === 0) {
              launched = true;
              break;
            }
          } catch {
            continue;
          }
        }
        if (launched) {
          writeSecretMigration();
          app.relaunch();
          app.exit(0);
        } else {
          shell.openPath(destPath);
        }
      } else if (format === "exe") {
        sendInstalling();
        spawn(destPath, [], { detached: true, stdio: "ignore" }).unref();
        app.exit(0);
      } else if (format === "dmg") {
        sendInstalling();
        spawn("hdiutil", ["attach", destPath], {
          detached: true,
          stdio: "ignore",
        }).unref();
      }

      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message };
    } finally {
      _updateAbortController = null;
    }
  });

  ipcMain.handle("cancel-update", () => {
    _updateAbortController?.abort();
  });

  // ── Proxy release-note images through the main process ───────────────────
  // Codeberg (and GitHub) release images are blocked by Electron's renderer
  // CSP. Fetch them here in the main process and return a base64 data-URI.

  const ALLOWED_IMAGE_HOSTS = new Set([
    "codeberg.org",
    "github.com",
    "user-images.githubusercontent.com",
    "private-user-images.githubusercontent.com",
    "objects.githubusercontent.com",
  ]);
  const IMAGE_SIZE_LIMIT = 10 * 1024 * 1024; // 10 MB

  const fetchImageSecure = (url, resolve, redirectDepth = 0) => {
    if (redirectDepth > 1) return resolve(null);
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return resolve(null);
    }
    if (parsed.protocol !== "https:") return resolve(null);
    if (!ALLOWED_IMAGE_HOSTS.has(parsed.hostname)) return resolve(null);

    https
      .get(
        url,
        { headers: { "User-Agent": "Streambert-ReleaseNotes" } },
        (res) => {
          if (
            res.statusCode >= 300 &&
            res.statusCode < 400 &&
            res.headers.location
          ) {
            res.resume();
            const next = res.headers.location.startsWith("http")
              ? res.headers.location
              : new URL(res.headers.location, url).toString();
            return fetchImageSecure(next, resolve, redirectDepth + 1);
          }
          if (res.statusCode !== 200) {
            res.resume();
            return resolve(null);
          }
          const ct = res.headers["content-type"] || "";
          if (!ct.startsWith("image/")) {
            res.resume();
            return resolve(null);
          }

          const chunks = [];
          let total = 0;
          res.on("data", (c) => {
            total += c.length;
            if (total > IMAGE_SIZE_LIMIT) {
              res.destroy();
              return resolve(null);
            }
            chunks.push(c);
          });
          res.on("end", () =>
            resolve(
              `data:${ct};base64,${Buffer.concat(chunks).toString("base64")}`,
            ),
          );
          res.on("error", () => resolve(null));
        },
      )
      .on("error", () => resolve(null));
  };

  ipcMain.handle(
    "fetch-release-image",
    (_, { url }) => new Promise((resolve) => fetchImageSecure(url, resolve)),
  );

  // ── Query video progress across all webview frames ────────────────────────
  // executeJavaScript on a webview only reaches the top frame.
  // VidSrc / 2embed nest the player inside cross-origin iframes, iterate
  // all frames from the main process where same-origin restrictions don't apply.
  ipcMain.handle("query-video-progress", async (_, webContentsId) => {
    try {
      const { webContents } = require("electron");
      const wc = webContents.fromId(webContentsId);
      if (!wc || wc.isDestroyed()) return null;

      // Recursively collect all frames
      const allFrames = [];
      const collect = (frame) => {
        allFrames.push(frame);
        for (const child of frame.frames || []) collect(child);
      };
      collect(wc.mainFrame);

      const JS = `
        (() => {
          // DeVideoSrc exposes window.meinecloudPlayer (sync getters). Prefer it,
          // fall back to the plain <video> lookup if it is missing / async.
          const P = window.meinecloudPlayer;
          if (P && typeof P.getCurrentTime === 'function') {
            try {
              const t = P.getCurrentTime();
              const d = P.getDuration();
              const paused = P.getPaused();
              if (typeof t === 'number' && typeof d === 'number' && typeof paused === 'boolean') {
                if (!(d > 0) || d === Infinity || paused) return null;
                return { currentTime: t, duration: d, recentUserSeek: false, lastUserSeekTo: null };
              }
            } catch (e) {}
          }
          const v = document.querySelector('video');
          if (!v || !v.duration || v.duration === Infinity || v.paused) return null;
          if (!v._seekTracked) {
            v._seekTracked = true;
            v.addEventListener('seeked', () => {
              v._lastUserSeek = Date.now();
              v._lastUserSeekTo = v.currentTime;
            });
          }
          return {
            currentTime: v.currentTime,
            duration: v.duration,
            recentUserSeek: v._lastUserSeek ? (Date.now() - v._lastUserSeek < 6000) : false,
            lastUserSeekTo: v._lastUserSeekTo ?? null,
          };
        })()
      `;

      for (const frame of allFrames) {
        try {
          const result = await frame.executeJavaScript(JS);
          if (result && result.duration > 0) return result;
        } catch {}
      }
      return null;
    } catch {
      return null;
    }
  });

  // ── Seek the embed player's <video> ───────────────────────────────────────
  // Resume and skip have to reach the same element the progress query finds,
  // which may live in a nested cross-origin iframe: only the main process can
  // walk every frame. `relative` adds to the current position (skip ±90 s).
  ipcMain.handle(
    "seek-video-progress",
    async (_, { webContentsId, seconds, relative = false } = {}) => {
      try {
        const { webContents } = require("electron");
        const wc = webContents.fromId(webContentsId);
        if (!wc || wc.isDestroyed()) return { ok: false };
        const value = Number(seconds);
        if (!Number.isFinite(value)) return { ok: false };

        const frames = [];
        const collect = (frame) => {
          frames.push(frame);
          for (const child of frame.frames || []) collect(child);
        };
        collect(wc.mainFrame);

        const JS = `
          (() => {
            const v = document.querySelector('video');
            if (!v) return { ok: false };
            const duration = Number.isFinite(v.duration) ? v.duration : 0;
            if (!duration) return { ok: false };
            const current = Number(v.currentTime) || 0;
            let target = ${relative ? "current" : "0"} + ${value};
            target = Math.max(0, Math.min(duration - 1, target));
            if (Math.abs(current - target) < 1) {
              return { ok: true, currentTime: current, skipped: true };
            }
            try {
              v.currentTime = target;
            } catch (e) {
              return { ok: false };
            }
            return { ok: true, currentTime: target };
          })()
        `;

        for (const frame of frames) {
          try {
            const result = await frame.executeJavaScript(JS);
            if (result?.ok) return result;
          } catch {}
        }
        return { ok: false };
      } catch {
        return { ok: false };
      }
    },
  );

  // ── Read the provider's playback clock (app subtitle layer) ───────────────
  // The app's own subtitle overlay is drawn in the host window, so it needs the
  // position of the provider's <video> several times per second, including
  // while paused and right after a seek. Every frame is walked because the
  // video usually lives in a nested cross-origin iframe; when several frames
  // hold a video (an ad frame, a trailer), the longest one is the feature.
  ipcMain.handle("read-video-time", async (_, webContentsId) => {
    try {
      const { webContents } = require("electron");
      const wc = webContents.fromId(webContentsId);
      if (!wc || wc.isDestroyed()) return null;

      const frames = [];
      const collect = (frame) => {
        frames.push(frame);
        for (const child of frame.frames || []) collect(child);
      };
      collect(wc.mainFrame);

      const JS = `
        (() => {
          const out = [];
          const push = (currentTime, duration, paused, playbackRate) => {
            out.push({
              currentTime: Number(currentTime) || 0,
              duration: Number.isFinite(Number(duration)) ? Number(duration) : 0,
              paused: !!paused,
              playbackRate: Number(playbackRate) > 0 ? Number(playbackRate) : 1,
            });
          };
          for (const v of document.querySelectorAll('video')) {
            push(v.currentTime, v.duration, v.paused, v.playbackRate);
          }
          // DeVideoSrc exposes sync getters instead of a reachable <video>.
          const P = window.meinecloudPlayer;
          if (P && typeof P.getCurrentTime === 'function') {
            try {
              push(P.getCurrentTime(), P.getDuration(), P.getPaused && P.getPaused(), 1);
            } catch (e) {}
          }
          return out;
        })()
      `;

      let best = null;
      for (const frame of frames) {
        try {
          const result = await frame.executeJavaScript(JS);
          if (!Array.isArray(result)) continue;
          for (const entry of result) {
            if (!entry || typeof entry !== "object") continue;
            if (!best || entry.duration > best.duration) best = entry;
          }
        } catch {}
      }
      if (!best) return null;
      return {
        ok: true,
        currentTime: best.currentTime,
        duration: best.duration,
        paused: best.paused,
        playbackRate: best.playbackRate,
      };
    } catch {
      return null;
    }
  });

  // ── Tell the guest's frames what the host's fullscreen state is ───────────
  // The app owns fullscreen (the player wrapper is the fullscreen element), so
  // a player that reads document.fullscreenElement has to be told when the
  // host entered or left it, for instance after Esc.
  ipcMain.handle(
    "sync-guest-fullscreen",
    async (_, { webContentsId, active = false } = {}) => {
      try {
        const { webContents } = require("electron");
        const wc = webContents.fromId(webContentsId);
        if (!wc || wc.isDestroyed()) return { ok: false };
        const frames = wc.mainFrame?.framesInSubtree?.length
          ? wc.mainFrame.framesInSubtree
          : (() => {
              const list = [];
              const collect = (frame) => {
                list.push(frame);
                for (const child of frame.frames || []) collect(child);
              };
              if (wc.mainFrame) collect(wc.mainFrame);
              return list;
            })();
        const JS = `
          (() => {
            const state = window.__streambertFullscreen;
            if (state && typeof state.sync === "function") {
              state.sync(${active ? "true" : "false"});
              return true;
            }
            return false;
          })()
        `;
        for (const frame of frames) {
          try {
            if (frame.isDestroyed?.() || frame.detached) continue;
            await frame.executeJavaScript(JS);
          } catch {}
        }
        return { ok: true };
      } catch {
        return { ok: false };
      }
    },
  );

  // ── Switch the provider's own captions off / on ───────────────────────────
  // The app draws its own subtitles, so the provider's track has to go or the
  // viewer sees two sets of lines. No provider documents a "subtitles off" URL
  // parameter, so the player's own API is used inside every frame, and the
  // result is re-asserted: providers replace the <video> on a quality change or
  // a server switch and re-enable the track they were on.
  //
  // Turning them back on restores what was switched off (the selected hls.js
  // track, the JW captions index, the text tracks that were showing). It is
  // best effort by nature: a provider that rebuilt its player in between has
  // nothing left to restore.
  ipcMain.handle(
    "set-provider-captions",
    async (_, { webContentsId, enabled = false } = {}) => {
      try {
        const { webContents } = require("electron");
        const wc = webContents.fromId(webContentsId);
        if (!wc || wc.isDestroyed()) return { ok: false };

        const subtree = wc.mainFrame?.framesInSubtree;
        let frames;
        if (subtree?.length) frames = subtree;
        else {
          frames = [];
          const collect = (frame) => {
            frames.push(frame);
            for (const child of frame.frames || []) collect(child);
          };
          if (wc.mainFrame) collect(wc.mainFrame);
        }

        const JS = `
          (() => {
            const ENABLED = ${enabled ? "true" : "false"};
            const state = window.__streambertCaptions ||
              (window.__streambertCaptions = {
                off: false,
                timer: null,
                observer: null,
                scheduled: false,
                sheet: null,
                hlsSaved: null,
                jwSaved: null,
                vjsSaved: null,
              });
            const videos = () => Array.from(document.querySelectorAll("video"));
            const CAPTION_CSS =
              ".jw-captions,.plyr__captions,.vjs-text-track-display," +
              ".shaka-text-container,.dplayer-subtitle,.artplayer-subtitle" +
              "{display:none!important}";

            const disableTracks = (video) => {
              const saved = video.__streambertSaved ||
                (video.__streambertSaved = { tracks: [] });
              let changed = 0;
              let tracks;
              try { tracks = video.textTracks; } catch (e) { return 0; }
              for (let i = 0; i < tracks.length; i += 1) {
                const track = tracks[i];
                if (track.mode === "disabled") continue;
                if (!saved.tracks.some((entry) => entry.index === i))
                  saved.tracks.push({ index: i, mode: track.mode });
                try { track.mode = "disabled"; changed += 1; } catch (e) {}
              }
              // A <track default> element turns its track back on when it
              // loads; clearing the flag keeps it off until it is restored.
              for (const el of Array.from(video.querySelectorAll("track"))) {
                if (el.default) {
                  el.__streambertDefault = true;
                  try { el.default = false; changed += 1; } catch (e) {}
                }
              }
              return changed;
            };

            const restoreTracks = (video) => {
              const saved = video.__streambertSaved;
              if (saved) {
                for (const entry of saved.tracks) {
                  const track = video.textTracks[entry.index];
                  if (track && track.mode === "disabled") {
                    try { track.mode = entry.mode; } catch (e) {}
                  }
                }
              }
              for (const el of Array.from(video.querySelectorAll("track"))) {
                if (el.__streambertDefault) {
                  el.__streambertDefault = false;
                  try { el.default = true; } catch (e) {}
                }
              }
              delete video.__streambertSaved;
            };

            const players = () => {
              const found = [];
              const push = (name, player) => { if (player) found.push([name, player]); };
              try {
                const hls = window.hls
                  || (window.player && window.player.hls)
                  || (window.Hls && Array.isArray(window.Hls.instances) ? window.Hls.instances[0] : null);
                if (hls) push("hls", hls);
              } catch (e) {}
              try {
                if (typeof window.jwplayer === "function") push("jw", window.jwplayer());
              } catch (e) {}
              try {
                const vjs = window.videojs;
                if (vjs && typeof vjs.getAllPlayers === "function") {
                  for (const player of vjs.getAllPlayers() || []) push("videojs", player);
                } else if (vjs && typeof vjs.getPlayers === "function") {
                  for (const player of Object.values(vjs.getPlayers() || {})) push("videojs", player);
                }
              } catch (e) {}
              for (const key of ["player", "shakaPlayer", "artplayer", "dp", "plyr"]) {
                try { if (window[key]) push(key, window[key]); } catch (e) {}
              }
              return found;
            };

            const applyPlayers = (on) => {
              for (const [name, player] of players()) {
                try {
                  if (name === "hls") {
                    if (!on) {
                      if (state.hlsSaved === null) {
                        state.hlsSaved = {
                          track: player.subtitleTrack,
                          display: player.subtitleDisplay,
                        };
                      }
                      if ("subtitleTrack" in player) player.subtitleTrack = -1;
                      if ("subtitleDisplay" in player) player.subtitleDisplay = false;
                    } else if (state.hlsSaved) {
                      if ("subtitleDisplay" in player)
                        player.subtitleDisplay = state.hlsSaved.display !== false;
                      if ("subtitleTrack" in player && state.hlsSaved.track >= 0)
                        player.subtitleTrack = state.hlsSaved.track;
                    }
                  } else if (name === "jw") {
                    if (!on) {
                      if (state.jwSaved === null && typeof player.getCurrentCaptions === "function")
                        state.jwSaved = player.getCurrentCaptions();
                      if (typeof player.setCurrentCaptions === "function")
                        player.setCurrentCaptions(0);
                    } else if (state.jwSaved !== null && typeof player.setCurrentCaptions === "function") {
                      player.setCurrentCaptions(state.jwSaved);
                    }
                  } else if (name === "videojs") {
                    const tracks = typeof player.textTracks === "function" ? player.textTracks() : null;
                    for (const track of tracks || []) {
                      if (!on) {
                        if (track.mode === "disabled") continue;
                        if (!state.vjsSaved) state.vjsSaved = [];
                        if (!state.vjsSaved.some((entry) => entry.track === track))
                          state.vjsSaved.push({ track, mode: track.mode });
                        track.mode = "disabled";
                      }
                    }
                    if (on && state.vjsSaved) {
                      for (const entry of state.vjsSaved) {
                        try { entry.track.mode = entry.mode; } catch (e) {}
                      }
                      state.vjsSaved = null;
                    }
                  } else if (typeof player.setTextTrackVisibility === "function") {
                    player.setTextTrackVisibility(on);
                  }
                } catch (e) {}
              }
            };

            // Players that draw cues into their own DOM instead of a text track.
            const setDomCaptions = (on) => {
              if (!on && !state.sheet) {
                try {
                  const sheet = new CSSStyleSheet();
                  sheet.replaceSync(CAPTION_CSS);
                  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
                  state.sheet = sheet;
                } catch (e) {}
              } else if (on && state.sheet) {
                try {
                  document.adoptedStyleSheets = document.adoptedStyleSheets
                    .filter((sheet) => sheet !== state.sheet);
                } catch (e) {}
                state.sheet = null;
              }
            };

            const hookVideo = (video) => {
              if (video.__streambertCaptionHooks) return;
              video.__streambertCaptionHooks = true;
              const off = () => { if (state.off) disableTracks(video); };
              try {
                video.textTracks.addEventListener("change", off);
                video.textTracks.addEventListener("addtrack", off);
              } catch (e) {}
              video.addEventListener("loadedmetadata", off);
            };

            const runOff = () => {
              if (!state.off) return;
              applyPlayers(false);
              for (const video of videos()) {
                disableTracks(video);
                hookVideo(video);
              }
            };

            if (!ENABLED) {
              state.off = true;
              if (!state.timer) state.timer = setInterval(runOff, 1500);
              if (!state.observer) {
                const schedule = () => {
                  if (state.scheduled) return;
                  state.scheduled = true;
                  setTimeout(() => {
                    state.scheduled = false;
                    runOff();
                  }, 250);
                };
                try {
                  state.observer = new MutationObserver(schedule);
                  state.observer.observe(document.documentElement || document, {
                    childList: true,
                    subtree: true,
                  });
                } catch (e) {}
              }
              runOff();
              setDomCaptions(false);
              return { ok: true, enabled: false, videos: videos().length };
            }

            state.off = false;
            if (state.timer) { clearInterval(state.timer); state.timer = null; }
            if (state.observer) {
              try { state.observer.disconnect(); } catch (e) {}
              state.observer = null;
            }
            state.scheduled = false;
            applyPlayers(true);
            for (const video of videos()) restoreTracks(video);
            setDomCaptions(true);
            return { ok: true, enabled: true, videos: videos().length };
          })()
        `;

        let videos = 0;
        for (const frame of frames) {
          try {
            if (frame.isDestroyed?.() || frame.detached) continue;
            const result = await frame.executeJavaScript(JS);
            if (result?.ok) videos += Number(result.videos) || 0;
          } catch {}
        }
        return { ok: true, enabled: !!enabled, videos };
      } catch {
        return { ok: false };
      }
    },
  );

  // ── The provider's own subtitle tracks ───────────────────────────────────
  // Most servers ship subtitles for the exact file they serve, which makes
  // them the only ones that are in sync by construction. These two handlers
  // list those tracks (text tracks, hls.js and JW Player captions) and show
  // the one the viewer picks, without touching any other player state.
  const TRACK_KEYS_JS = `
    const textTrackKey = (track, index) =>
      'tt:' + index + ':' + (track.kind || 'subtitles') + ':' + (track.language || '') + ':' + (track.label || '');
    const hlsTrackKey = (track, index) =>
      'hls:' + index + ':' + (track.lang || '') + ':' + (track.name || '');
    const jwTrackKey = (caption, index) =>
      'jw:' + index + ':' + ((caption && caption.label) || '');
    const isRealCaption = (caption) => {
      const label = String((caption && caption.label) || '').trim().toLowerCase();
      return label !== '' && label !== 'off' && label !== 'none';
    };
    const hlsPlayers = () => {
      const found = [];
      try {
        const hls = window.hls
          || (window.player && window.player.hls)
          || (window.Hls && Array.isArray(window.Hls.instances) ? window.Hls.instances[0] : null);
        if (hls && Array.isArray(hls.subtitleTracks)) found.push(hls);
      } catch (e) {}
      return found;
    };
    const jwPlayer = () => {
      try { return typeof window.jwplayer === 'function' ? window.jwplayer() : null; } catch (e) { return null; }
    };
  `;

  ipcMain.handle("list-provider-captions", async (_, { webContentsId } = {}) => {
    try {
      const { webContents } = require("electron");
      const wc = webContents.fromId(webContentsId);
      if (!wc || wc.isDestroyed()) return { ok: false, tracks: [] };

      const JS = `
        (() => {
          ${TRACK_KEYS_JS}
          const out = [];
          const seen = {};
          const add = (key, label, language, source, active) => {
            if (!key || seen[key]) return;
            seen[key] = true;
            out.push({
              key,
              label: String(label || '').slice(0, 80),
              language: String(language || '').slice(0, 20),
              source,
              active: !!active,
            });
          };
          for (const video of Array.from(document.querySelectorAll('video'))) {
            let tracks;
            try { tracks = video.textTracks; } catch (e) { tracks = null; }
            if (!tracks) continue;
            for (let i = 0; i < tracks.length; i += 1) {
              const track = tracks[i];
              const kind = track.kind || 'subtitles';
              if (kind !== 'subtitles' && kind !== 'captions') continue;
              add(textTrackKey(track, i), track.label || track.language || ('Subtitle ' + (i + 1)),
                track.language, 'video', track.mode === 'showing');
            }
          }
          for (const hls of hlsPlayers()) {
            hls.subtitleTracks.forEach((track, index) => {
              add(hlsTrackKey(track, index), track.name || track.lang || ('Subtitle ' + (index + 1)),
                track.lang, 'hls', hls.subtitleTrack === index && hls.subtitleDisplay !== false);
            });
          }
          const jw = jwPlayer();
          if (jw && typeof jw.getCaptionsList === 'function') {
            let list = [];
            try { list = jw.getCaptionsList() || []; } catch (e) {}
            let current = 0;
            try { current = jw.getCurrentCaptions(); } catch (e) {}
            list.forEach((caption, index) => {
              if (!isRealCaption(caption)) return;
              add(jwTrackKey(caption, index), caption.label, '', 'jw', index === current);
            });
          }
          return out;
        })()
      `;

      const tracks = [];
      const seen = new Set();
      const results = await runInGuestFrames(wc, JS);
      results.forEach((list, frameIndex) => {
        if (!Array.isArray(list)) return;
        for (const entry of list) {
          if (!entry || typeof entry.key !== "string") continue;
          const id = `${frameIndex}:${entry.key}`;
          if (seen.has(id)) continue;
          seen.add(id);
          tracks.push({ ...entry, id });
        }
      });
      return { ok: true, tracks };
    } catch {
      return { ok: false, tracks: [] };
    }
  });

  ipcMain.handle(
    "select-provider-caption",
    async (_, { webContentsId, key = null } = {}) => {
      try {
        const { webContents } = require("electron");
        const wc = webContents.fromId(webContentsId);
        if (!wc || wc.isDestroyed()) return { ok: false };
        const target = typeof key === "string" && key ? key.slice(0, 200) : null;

        const JS = `
          (() => {
            ${TRACK_KEYS_JS}
            const TARGET = ${JSON.stringify(target)};
            // The app switches provider captions off with a loop; a deliberate
            // choice has to stop that loop first or it would undo this one.
            const state = window.__streambertCaptions;
            if (state) {
              state.off = false;
              state.scheduled = false;
              if (state.timer) { clearInterval(state.timer); state.timer = null; }
              if (state.observer) {
                try { state.observer.disconnect(); } catch (e) {}
                state.observer = null;
              }
              if (state.sheet) {
                try {
                  document.adoptedStyleSheets = document.adoptedStyleSheets
                    .filter((sheet) => sheet !== state.sheet);
                } catch (e) {}
                state.sheet = null;
              }
            }
            let applied = 0;
            for (const video of Array.from(document.querySelectorAll('video'))) {
              let tracks;
              try { tracks = video.textTracks; } catch (e) { tracks = null; }
              if (!tracks) continue;
              const elements = Array.from(video.querySelectorAll('track'));
              for (let i = 0; i < tracks.length; i += 1) {
                const track = tracks[i];
                const kind = track.kind || 'subtitles';
                if (kind !== 'subtitles' && kind !== 'captions') continue;
                const want = TARGET !== null && textTrackKey(track, i) === TARGET;
                const mode = want ? 'showing' : 'disabled';
                if (track.mode !== mode) { try { track.mode = mode; } catch (e) {} }
                if (want) applied += 1;
                // A <track default> element turns its track back on when it loads.
                const element = elements.find((node) => node.track === track);
                if (element && !want && element.default) {
                  element.__streambertDefault = true;
                  try { element.default = false; } catch (e) {}
                }
              }
            }
            for (const hls of hlsPlayers()) {
              const list = hls.subtitleTracks || [];
              const index = TARGET === null
                ? -1
                : list.findIndex((track, i) => hlsTrackKey(track, i) === TARGET);
              try {
                if (index >= 0) {
                  hls.subtitleTrack = index;
                  hls.subtitleDisplay = true;
                  applied += 1;
                } else if ('subtitleTrack' in hls) {
                  hls.subtitleTrack = -1;
                  if ('subtitleDisplay' in hls) hls.subtitleDisplay = false;
                }
              } catch (e) {}
            }
            const jw = jwPlayer();
            if (jw && typeof jw.setCurrentCaptions === 'function') {
              let list = [];
              try { list = (jw.getCaptionsList && jw.getCaptionsList()) || []; } catch (e) {}
              const index = TARGET === null
                ? -1
                : list.findIndex((caption, i) => jwTrackKey(caption, i) === TARGET);
              const offIndex = Math.max(0, list.findIndex((caption) => !isRealCaption(caption)));
              try {
                if (index >= 0) {
                  jw.setCurrentCaptions(index);
                  applied += 1;
                } else {
                  jw.setCurrentCaptions(offIndex);
                }
              } catch (e) {}
            }
            return { ok: applied > 0, applied };
          })()
        `;

        let applied = 0;
        for (const result of await runInGuestFrames(wc, JS)) {
          applied += Number(result?.applied) || 0;
        }
        return { ok: true, applied };
      } catch {
        return { ok: false };
      }
    },
  );
}

// ── Central audio-device-change recovery (macOS HDMI/TV fix) ─────────────────
// When the user switches audio output (e.g. Speakers → HDMI TV), Chromium
// suspends every AudioContext in every session.

function registerAudioDeviceRecovery() {
  if (process.platform !== "darwin") return; // only needed on macOS

  const { session, webContents, ipcMain: ipc } = require("electron");

  const RECOVERY_JS = `
    (() => {
      async function recoverAudio() {
        const ctxs = window.__audioContexts || [];
        for (const ctx of ctxs) {
          try { if (ctx.state === 'suspended') await ctx.resume(); } catch {}
        }
        const v = document.querySelector('video');
        if (!v || v.paused) return;
        const t = v.currentTime;
        try {
          v.pause();
          await new Promise(r => setTimeout(r, 80));
          v.currentTime = t;
          await v.play();
        } catch {}
      }
      recoverAudio();
    })()
  `;

  const recoverAllWebContents = () => {
    for (const wc of webContents.getAllWebContents()) {
      if (wc.isDestroyed()) continue;
      wc.executeJavaScript(RECOVERY_JS).catch(() => {});
      try {
        for (const frame of wc.mainFrame?.framesInSubtree ?? []) {
          try {
            frame.executeJavaScript(RECOVERY_JS);
          } catch {}
        }
      } catch {}
    }
  };

  // Hook 1: Chromium's built-in device-selection event
  session.defaultSession.on(
    "select-audio-device",
    (event, details, callback) => {
      callback(""); // let Chromium pick the default, don't block
      setTimeout(recoverAllWebContents, 150);
    },
  );

  // Hook 2: renderer sends this when navigator.mediaDevices fires "devicechange"
  ipc.on("audio-device-changed", () => setTimeout(recoverAllWebContents, 150));
}

module.exports = {
  register,
  registerAudioDeviceRecovery,
  rememberStreamMeta,
  hasStreamMeta,
  getStreamMeta,
};
