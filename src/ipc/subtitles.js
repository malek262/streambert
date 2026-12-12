// ── IPC: Subtitles ────────────────────────────────────────────────────────────
// Handles subtitle search (SubDL + Wyzie), ZIP extraction, download-for-file,
// subtitle text for the player's own subtitle layer, and the subtitle registry
// in the downloads store.

const { ipcMain } = require("electron");
const path = require("path");
const fs = require("fs");
const os = require("os");
const {
  SUBTITLE_EXTS,
  decodeSubtitleBytes,
  episodeMarkers,
  extensionOf,
  extractSubtitleFromZip,
} = require("./subtitleArchive");

// ── Robust fetch with timeout (AbortSignal.timeout is unreliable in some Electron versions) ──
function fetchWithTimeout(url, options = {}, ms = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return fetch(url, { ...options, signal: controller.signal }).finally(() =>
    clearTimeout(timer),
  );
}

// Subtitle files are text; anything larger is a mistake or an attack.
const MAX_SUBTITLE_BYTES = 5 * 1024 * 1024;

// Only these hosts may serve a subtitle file. Search results are third-party
// data, so a hostile row must not be able to make the main process fetch an
// arbitrary address.
const SUBTITLE_HOSTS = ["subdl.com", "wyzie.io", "wyzie.ru"];

function isAllowedSubtitleUrl(value) {
  let parsed;
  try {
    parsed = new URL(String(value));
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  const host = parsed.hostname.toLowerCase();
  return SUBTITLE_HOSTS.some(
    (allowed) => host === allowed || host.endsWith(`.${allowed}`),
  );
}

function absoluteSubdlUrl(value) {
  const raw = String(value || "");
  if (!raw) return null;
  if (/^https?:\/\//i.test(raw)) return raw;
  return `https://dl.subdl.com${raw.startsWith("/") ? "" : "/"}${raw}`;
}

/**
 * The unpacked file of a SubDL row that belongs to the requested episode.
 * A season pack lists every episode; picking the wrong one would show another
 * episode's lines, so a file that names a different episode is never used.
 */
function pickUnpackedFile(files, { season, episode, languages } = {}) {
  const list = Array.isArray(files) ? files : [];
  const wanted = String(languages || "")
    .toLowerCase()
    .split(",")
    .map((code) => code.trim().split("-")[0])
    .filter(Boolean);
  const target = Number.isFinite(Number(episode)) ? Number(episode) : null;
  const targetSeason = Number.isFinite(Number(season)) ? Number(season) : null;

  const candidates = list
    .filter((file) => file && file.url)
    .map((file, index) => {
      const name = String(file.name || file.release_name || "");
      const marks = episodeMarkers(name);
      let rank = 2;
      if (target !== null && marks.length) {
        const hit = marks.some(
          (mark) =>
            mark.episode === target &&
            (targetSeason === null ||
              mark.season === null ||
              mark.season === targetSeason),
        );
        rank = hit ? 0 : 3;
      }
      // A file the server already labelled with the episode counts as a match
      // even when its name does not carry one.
      if (target !== null && !marks.length && Number(file.episode) === target)
        rank = 0;
      const language = String(file.language || "").toLowerCase().split("-")[0];
      const languageRank = wanted.length && wanted.includes(language) ? 0 : 1;
      const format = String(file.format || extensionOf(name)).toLowerCase();
      return { file, index, rank, languageRank, format };
    })
    .filter((candidate) => candidate.rank < 3);

  if (!candidates.length) return null;
  candidates.sort(
    (a, b) =>
      a.rank - b.rank ||
      a.languageRank - b.languageRank ||
      (SUBTITLE_EXTS.has(a.format) ? 0 : 1) - (SUBTITLE_EXTS.has(b.format) ? 0 : 1) ||
      a.index - b.index,
  );
  return candidates[0].file;
}

// ── Subtitle language extractor (from URL) ────────────────────────────────────

function extractSubtitleLang(url) {
  try {
    const u = new URL(url);
    for (const param of ["lang", "language", "locale", "sub", "l"]) {
      const v = u.searchParams.get(param);
      if (v && v.length >= 2 && v.length <= 20) return v.toLowerCase();
    }
    const pathname = u.pathname;
    const filename = pathname.split("/").filter(Boolean).pop() || "";
    const fileMatch = filename.match(/[._-]([a-z]{2,3})[._-]?(vtt|srt|ass)?$/i);
    if (fileMatch) return fileMatch[1].toLowerCase();
    const segments = pathname.split("/").filter(Boolean);
    for (const seg of segments.slice(0, -1)) {
      if (/^[a-z]{2,3}(-[A-Z]{2})?$/.test(seg)) return seg.toLowerCase();
    }
  } catch {}
  return "unknown";
}

// ── IPC registration ──────────────────────────────────────────────────────────

function register({ getDownloads, saveDownloads }) {
  // ── Subtitle search ────────────────────────────────────────────────────────
  // Both providers are queried when both keys are configured, and their rows
  // are merged: each one covers titles and languages the other misses. The
  // renderer orders them (src/utils/subtitleRank.mjs).
  ipcMain.handle(
    "search-subtitles",
    async (
      _,
      {
        tmdbId,
        mediaType,
        season,
        episode,
        languages,
        subdlApiKey,
        wyzieApiKey,
        excludeMachine = true,
      },
    ) => {
      function toSubDLLang(lang) {
        if (!lang) return "";
        return lang.split("-")[0].toUpperCase();
      }

      async function searchSubDL() {
        try {
          const params = new URLSearchParams({
            api_key: subdlApiKey,
            tmdb_id: String(tmdbId),
            type: mediaType === "tv" ? "tv" : "movie",
            subs_per_page: "30",
            // `releases` and `comment` are what make a row identifiable;
            // `unpack` lists the files inside a pack so the right episode can
            // be fetched without downloading the whole archive.
            releases: "1",
            comment: "1",
            unpack: "1",
          });
          if (mediaType === "tv" && season != null)
            params.set("season_number", String(season));
          if (mediaType === "tv" && episode != null)
            params.set("episode_number", String(episode));
          if (languages) params.set("languages", toSubDLLang(languages));

          const res = await fetchWithTimeout(
            `https://api.subdl.com/api/v1/subtitles?${params}`,
            { headers: { "User-Agent": "Streambert" } },
            12000,
          );
          if (!res.ok) {
            const errText = await res.text().catch(() => "");
            return {
              ok: false,
              error: `SubDL error ${res.status}: ${errText}`,
            };
          }
          const data = await res.json();
          if (!data.status)
            return { ok: false, error: "SubDL returned no results" };
          const rows = (data.subtitles || []).map((s) => {
            const unpacked = pickUnpackedFile(s.unpack_files, {
              season,
              episode,
              languages,
            });
            const name = s.name || s.release_name || "";
            return {
              file_id: `subdl_${s.sd_id}_${encodeURIComponent(s.url)}`,
              file_name: name,
              language: String(s.lang || s.language || "").toLowerCase(),
              release: s.release_name || name,
              releases: Array.isArray(s.releases) ? s.releases : [],
              comment: s.comment || "",
              uploader: s.author || "SubDL",
              // SubDL exposes neither a download count nor a rating.
              download_count: 0,
              hearing_impaired: !!s.hi,
              ai_translated: !!s.ai_translated,
              machine_translated: false,
              ratings: 0,
              fps: s.fps ? Number(s.fps) || null : null,
              from_trusted: false,
              via_subdl: true,
              format:
                String(unpacked?.format || "").toLowerCase() ||
                extensionOf(name),
              size: Number(unpacked?.size) || null,
              full_season: !!s.full_season,
              episode_from: s.episode_from ?? null,
              episode_end: s.episode_end ?? null,
              unpack_url: unpacked ? absoluteSubdlUrl(unpacked.url) : null,
              subtitle_page: s.subtitlePage || "",
            };
          });
          const results = excludeMachine
            ? rows.filter((row) => !row.ai_translated)
            : rows;
          if (results.length === 0)
            return { ok: false, error: "SubDL: no results" };
          return { ok: true, results, via_subdl: true };
        } catch (e) {
          const msg =
            e.name === "AbortError"
              ? "SubDL timed out, server may be temporarily unavailable"
              : e.message;
          return { ok: false, error: msg };
        }
      }

      async function searchWyzie() {
        try {
          const params = new URLSearchParams({
            id: String(tmdbId),
            format: "srt",
          });
          if (languages) params.set("language", languages);
          if (mediaType === "tv" && season != null)
            params.set("season", String(season));
          if (mediaType === "tv" && episode != null)
            params.set("episode", String(episode));
          // Machine-made rows are dropped before paging, at no extra cost.
          if (excludeMachine) params.set("machine", "exclude");
          params.set("sort", "downloads");
          params.set("key", wyzieApiKey);

          const res = await fetchWithTimeout(
            `https://sub.wyzie.io/search?${params}`,
            {},
            12000,
          );
          if (!res.ok) {
            if (res.status === 401 || res.status === 403) {
              return {
                ok: false,
                error: `Wyzie API key invalid or expired (${res.status})`,
                wyzie_auth_error: true,
              };
            }
            return { ok: false, error: `Wyzie error ${res.status}` };
          }
          const data = await res.json();
          const results = (Array.isArray(data) ? data : [])
            .filter((r) => r.url)
            .map((r, i) => {
              const rawUrl = r.url || "";
              const fullUrl = rawUrl.startsWith("http")
                ? rawUrl
                : `https://sub.wyzie.io${rawUrl.startsWith("/") ? "" : "/"}${rawUrl}`;
              const displayName =
                r.display_name ||
                r.name ||
                r.release_name ||
                r.title ||
                r.SubFileName ||
                r.fileName ||
                r.release ||
                "";
              const lang = (r.language || "").toUpperCase();
              const hiTag = r.isHearingImpaired ? " [HI]" : "";
              const aiTag = r.ai || r.isAiTranslated ? " [AI]" : "";
              const src = r.source ? ` · ${r.source}` : "";
              const fallback = `${lang} subtitle${hiTag}${aiTag}${src} #${i + 1}`;
              const machine = !!(r.machine ?? r.isMachineTranslated);
              return {
                file_id: `wyzie_${i}_${encodeURIComponent(fullUrl)}`,
                direct_url: fullUrl,
                file_name: displayName || fallback,
                language: String(r.language || "").toLowerCase(),
                release: r.release || displayName || fallback,
                releases: Array.isArray(r.releases) ? r.releases : [],
                uploader: "Wyzie",
                download_count: Number(r.downloadCount) || 0,
                hearing_impaired: !!r.isHearingImpaired,
                ai_translated: !!(r.ai ?? r.isAiTranslated),
                machine_translated: machine,
                ratings: 0,
                fps: null,
                from_trusted: false,
                via_wyzie: true,
                original_source: r.source || "",
                format: String(r.format || "").toLowerCase(),
                encoding: r.encoding || "",
                origin: r.origin || "",
                quality_flags: Array.isArray(r.quality?.flags)
                  ? r.quality.flags
                  : [],
                match_score: Number.isFinite(Number(r.match?.score))
                  ? Number(r.match.score)
                  : null,
                rank_score: Number.isFinite(Number(r.rank?.score))
                  ? Number(r.rank.score)
                  : null,
              };
            });
          if (results.length === 0)
            return { ok: false, error: "Wyzie: no results" };
          return { ok: true, results, via_wyzie: true };
        } catch (e) {
          const msg =
            e.name === "AbortError"
              ? "Subtitle service timed out, it may be temporarily down. Try adding a free SubDL API key in Settings for reliable results."
              : e.message;
          return { ok: false, error: msg };
        }
      }

      const errors = [];
      const searches = [];
      if (subdlApiKey) searches.push(searchSubDL());
      else errors.push("No SubDL API key");
      // Wyzie requires a key: the keyless host was retired and answers 401.
      if (wyzieApiKey) searches.push(searchWyzie());
      else errors.push("No Wyzie API key");

      if (!searches.length) {
        return {
          ok: false,
          error:
            "No subtitle API key set. Add a Wyzie or SubDL key in Settings → Subtitles.",
          needs_key: true,
        };
      }

      const settled = await Promise.all(searches);
      const results = [];
      let anyOk = false;
      for (const outcome of settled) {
        if (outcome.ok) {
          anyOk = true;
          results.push(...outcome.results);
        } else {
          errors.push(outcome.error);
        }
      }
      if (!anyOk) {
        const allTimedOut = errors.every((e) => e && e.includes("timed out"));
        return {
          ok: false,
          error: allTimedOut
            ? "Subtitle service timed out, it may be temporarily down. Add a free SubDL API key in Settings for reliable results."
            : errors.join(" · "),
        };
      }
      return { ok: true, results, errors };
    },
  );

  // ── Subtitle text for the player's own subtitle layer ─────────────────────
  // Downloads one subtitle and returns its text. A SubDL row that lists its
  // files is fetched as a single file; otherwise the archive is opened and the
  // entry for the requested episode is taken.
  ipcMain.handle(
    "fetch-subtitle-text",
    async (
      _,
      { fileId, directUrl, unpackUrl, language, encoding, season, episode } = {},
    ) => {
      try {
        let url = null;
        if (unpackUrl && isAllowedSubtitleUrl(unpackUrl)) url = unpackUrl;
        else if (directUrl && isAllowedSubtitleUrl(directUrl)) url = directUrl;
        else if (String(fileId || "").startsWith("subdl_")) {
          const parts = String(fileId).split("_");
          url = absoluteSubdlUrl(decodeURIComponent(parts.slice(2).join("_")));
        } else if (String(fileId || "").startsWith("wyzie_")) {
          url = decodeURIComponent(String(fileId).split("_").slice(2).join("_"));
        }
        if (!url) return { ok: false, error: "Unknown subtitle source" };
        if (!isAllowedSubtitleUrl(url))
          return { ok: false, error: "Blocked subtitle host" };

        const res = await fetchWithTimeout(
          url,
          { headers: { "User-Agent": "Streambert" } },
          30000,
        );
        if (!res.ok)
          return { ok: false, error: `Subtitle download error ${res.status}` };
        const buffer = Buffer.from(await res.arrayBuffer());
        if (buffer.length > MAX_SUBTITLE_BYTES)
          return { ok: false, error: "Subtitle file is too large" };

        let bytes = buffer;
        let fileName = "";
        const isZip =
          buffer.length > 4 && buffer[0] === 0x50 && buffer[1] === 0x4b;
        if (isZip) {
          const extracted = extractSubtitleFromZip(buffer, { season, episode });
          if (!extracted)
            return {
              ok: false,
              error: "No subtitle for this episode in the archive",
            };
          bytes = extracted.data;
          fileName = extracted.name;
        } else {
          try {
            fileName = decodeURIComponent(
              new URL(url).pathname.split("/").filter(Boolean).pop() || "",
            );
          } catch {}
        }

        const decoded = decodeSubtitleBytes(bytes, { language, encoding });
        return {
          ok: true,
          text: decoded.text,
          encoding: decoded.encoding,
          file_name: fileName,
          format: extensionOf(fileName),
        };
      } catch (e) {
        return { ok: false, error: e.message };
      }
    },
  );

  // ── Get subtitle download URL ─────────────────────────────────────────────
  const TEMP_SUB_TTL_MS = 5 * 60 * 1000; // 5 minutes

  ipcMain.handle("get-subtitle-url", async (_, { fileId, season, episode }) => {
    try {
      if (String(fileId).startsWith("subdl_")) {
        const parts = String(fileId).split("_");
        const subdlPath = decodeURIComponent(parts.slice(2).join("_"));
        const downloadUrl = `https://dl.subdl.com${subdlPath}`;
        const res = await fetchWithTimeout(
          downloadUrl,
          { headers: { "User-Agent": "Streambert" } },
          30000,
        );
        if (!res.ok)
          return { ok: false, error: `SubDL download error ${res.status}` };
        const zipBuffer = Buffer.from(await res.arrayBuffer());
        const extracted = extractSubtitleFromZip(zipBuffer, { season, episode });
        if (!extracted)
          return { ok: false, error: "No subtitle file found in SubDL ZIP" };

        // extracted.name is already basename-sanitised by extractSubtitleFromZip.
        const safeName = path.basename(extracted.name);
        const tmpPath = path.join(
          os.tmpdir(),
          `streambert_sub_${Date.now()}_${safeName}`,
        );
        fs.writeFileSync(tmpPath, extracted.data);

        // Schedule automatic cleanup so temp subtitles don't accumulate
        setTimeout(() => {
          try {
            if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
          } catch {}
        }, TEMP_SUB_TTL_MS);

        return {
          ok: true,
          url: `file://${tmpPath}`,
          file_name: extracted.name,
          remaining: null,
          reset_time: null,
          via_subdl: true,
        };
      }

      if (String(fileId).startsWith("wyzie_")) {
        const url = decodeURIComponent(
          String(fileId).split("_").slice(2).join("_"),
        );
        return {
          ok: true,
          url,
          file_name: "",
          remaining: null,
          reset_time: null,
          via_wyzie: true,
        };
      }

      return { ok: false, error: "Unknown subtitle source" };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  // ── Download subtitles for an already-completed file ──────────────────────
  ipcMain.handle(
    "download-subtitles-for-file",
    async (_, { filePath, selectedSubs }) => {
      try {
        const resolvedFilePath = path.resolve(filePath);

        // The target must be an existing regular file.
        let targetStat;
        try {
          targetStat = fs.statSync(resolvedFilePath);
        } catch {
          return { ok: false, error: "Target file does not exist" };
        }
        if (!targetStat.isFile()) {
          return { ok: false, error: "Target path is not a file" };
        }

        // The file must reside inside a directory that was previously chosen
        // by the user as a download location (present in the downloads store),
        // OR it must be a known filePath from the registry.  This prevents a
        // compromised renderer from writing subtitle files to arbitrary paths.
        const allDownloads = getDownloads();
        const resolvedDir = path.dirname(resolvedFilePath);
        const isKnownFile = allDownloads.some(
          (d) => d.filePath && path.resolve(d.filePath) === resolvedFilePath,
        );
        const isInKnownDownloadDir = allDownloads.some((d) => {
          if (!d.downloadPath) return false;
          const dp = path.resolve(d.downloadPath);
          return (
            resolvedDir === dp || resolvedDir.startsWith(dp + path.sep)
          );
        });
        if (!isKnownFile && !isInKnownDownloadDir) {
          return {
            ok: false,
            error: "File is not in a known download directory",
          };
        }

        const dir = path.dirname(resolvedFilePath);
        const baseName = path.basename(resolvedFilePath, path.extname(resolvedFilePath));
        const results = [];
        const langCounter = {};

        for (const sub of selectedSubs) {
          try {
            const langCode = (sub.language || sub.lang || "unknown").replace(
              /[^a-z0-9_-]/gi,
              "",
            );
            let fileData, ext;

            if (String(sub.file_id).startsWith("subdl_")) {
              const parts = String(sub.file_id).split("_");
              const subdlPath = decodeURIComponent(parts.slice(2).join("_"));
              const res = await fetchWithTimeout(
                `https://dl.subdl.com${subdlPath}`,
                { headers: { "User-Agent": "Streambert" } },
                30000,
              );
              if (!res.ok) continue;
              const zipBuf = Buffer.from(await res.arrayBuffer());
              const extracted = extractSubtitleFromZip(zipBuf);
              if (!extracted) continue;
              fileData = extracted.data;

              ext = extracted.name.split(".").pop().toLowerCase();
              if (!SUBTITLE_EXTS.has(ext)) continue;
            } else {
              const url =
                sub.direct_url ||
                (String(sub.file_id).startsWith("wyzie_")
                  ? decodeURIComponent(
                      String(sub.file_id).split("_").slice(2).join("_"),
                    )
                  : null);
              if (!url) continue;
              const res = await fetchWithTimeout(url, {}, 30000);
              if (!res.ok) continue;
              fileData = Buffer.from(await res.arrayBuffer());
              const urlExt = url.split("?")[0].split(".").pop().toLowerCase();
              ext = SUBTITLE_EXTS.has(urlExt) ? urlExt : "srt";
            }

            const lIdx = langCounter[langCode] ?? 0;
            langCounter[langCode] = lIdx + 1;
            const suffix = lIdx > 0 ? `.${lIdx}` : "";
            const destPath = path.join(
              dir,
              `${baseName}.${langCode}${suffix}.${ext}`,
            );
            fs.writeFileSync(destPath, fileData);
            results.push({
              lang: langCode,
              path: destPath,
              file_id: sub.file_id || null,
              release: sub.release || sub.file_name || null,
              source: sub.via_subdl ? "subdl" : "wyzie",
            });
          } catch (subErr) {
            console.error("Subtitle download error:", subErr);
          }
        }

        // Merge into download registry
        if (results.length > 0 && resolvedFilePath) {
          const downloads = getDownloads();
          const idx = downloads.findIndex((d) => d.filePath === resolvedFilePath);
          if (idx >= 0) {
            const existing = downloads[idx].subtitlePaths || [];
            const existingFileIds = new Set(
              existing.map((s) => s.file_id).filter(Boolean),
            );
            downloads[idx].subtitlePaths = [
              ...existing,
              ...results.filter(
                (r) => !r.file_id || !existingFileIds.has(r.file_id),
              ),
            ];
            saveDownloads();
          }
        }

        return { ok: true, subtitlePaths: results };
      } catch (e) {
        return { ok: false, error: e.message };
      }
    },
  );

  // ── Prune subtitle paths that no longer exist on disk ─────────────────────
  ipcMain.handle("prune-subtitle-paths", (_, { downloadId }) => {
    try {
      const downloads = getDownloads();
      const idx = downloads.findIndex((d) => d.id === downloadId);
      if (idx < 0) return { ok: true, subtitlePaths: [] };
      const before = downloads[idx].subtitlePaths || [];
      const after = before.filter((sp) => {
        const p = typeof sp === "string" ? sp : sp?.path;
        return p && fs.existsSync(p);
      });
      if (after.length !== before.length) {
        downloads[idx].subtitlePaths = after;
        saveDownloads();
      }
      return { ok: true, subtitlePaths: after };
    } catch (e) {
      return { ok: false, error: e.message, subtitlePaths: [] };
    }
  });

  // ── Delete a single subtitle file ─────────────────────────────────────────
  ipcMain.handle("delete-subtitle-file", (_, { downloadId, subtitlePath }) => {
    try {
      if (subtitlePath && fs.existsSync(subtitlePath))
        fs.unlinkSync(subtitlePath);
      if (downloadId) {
        const downloads = getDownloads();
        const idx = downloads.findIndex((d) => d.id === downloadId);
        if (idx >= 0) {
          downloads[idx].subtitlePaths = (
            downloads[idx].subtitlePaths || []
          ).filter((sp) => sp.path !== subtitlePath);
          saveDownloads();
        }
      }
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });
}

module.exports = { register, extractSubtitleLang };
