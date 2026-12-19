/**
 * The series in the library, grouped from the download entries.
 *
 * A download entry is one episode (or a movie). Everything on the downloads
 * page that speaks about a series — the poster grid and the series page —
 * reads the same grouping from here, so a card and the page it opens can never
 * disagree about what is on disk.
 */

const SIZE_UNITS = {
  B: 1,
  KB: 1024,
  MB: 1024 ** 2,
  GB: 1024 ** 3,
  TB: 1024 ** 4,
};

/**
 * Bytes from a size string such as "1.2 GB" or "340 MB / 1.2 GB". A string
 * that carries no size is worth nothing.
 */
export function parseSize(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  const match = String(value ?? "").match(/([\d.]+)\s*(TB|GB|MB|KB|B)\b/i);
  if (!match) return 0;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount)) return 0;
  return amount * SIZE_UNITS[match[2].toUpperCase()];
}

/** Bytes as the short string the page shows; empty when there is nothing. */
export function formatBytes(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return "";
  if (value >= SIZE_UNITS.GB) return `${(value / SIZE_UNITS.GB).toFixed(2)} GB`;
  if (value >= SIZE_UNITS.MB) return `${(value / SIZE_UNITS.MB).toFixed(1)} MB`;
  return `${Math.round(value / SIZE_UNITS.KB)} KB`;
}

/** The container of a file on disk, upper case: "MP4", "TS", "MKV". */
export function fileExtension(filePath) {
  const match = String(filePath || "").match(/\.([a-z0-9]{2,5})$/i);
  return match ? match[1].toUpperCase() : "";
}

/** The file name of a path, without its folder. */
export function fileName(filePath) {
  const parts = String(filePath || "").split(/[\\/]/);
  return parts[parts.length - 1] || "";
}

/** A language code as the name a reader knows it by: "ar" → "Arabic". */
export function languageLabel(code, locale = "en") {
  const raw = String(code || "").trim();
  if (!raw) return "";
  const base = raw.split(/[-_]/)[0].toLowerCase();
  try {
    const label = new Intl.DisplayNames([locale], { type: "language" }).of(base);
    if (label && label.toLowerCase() !== base) return label;
  } catch {
    // An engine without DisplayNames falls back to the code itself.
  }
  return base.toUpperCase();
}

/** What identifies a series across its episodes. */
export function seriesKeyOf(entry) {
  return String(
    entry?.tmdbId || entry?.mediaId || entry?.seriesName || entry?.name || "",
  );
}

/**
 * Every series in the library: its seasons, its episodes and what they weigh.
 * The size counts the episodes that are on disk; an episode that is still
 * coming has no size yet.
 */
export function groupSeries(downloads) {
  const map = new Map();
  for (const entry of downloads || []) {
    if (entry?.mediaType !== "tv" || entry.season == null) continue;
    const key = seriesKeyOf(entry);
    if (!key) continue;
    const season = Number(entry.season);
    if (!Number.isFinite(season)) continue;
    if (!map.has(key)) {
      map.set(key, {
        key,
        tmdbId: entry.tmdbId || entry.mediaId || null,
        mediaId: entry.mediaId || entry.tmdbId || null,
        name:
          entry.seriesName ||
          String(entry.name || "").replace(/\s+S\d+\s*E\d+.*$/i, ""),
        posterPath: entry.posterPath || null,
        sourceId: entry.sourceId || null,
        seasons: new Map(),
      });
    }
    const series = map.get(key);
    if (!series.sourceId && entry.sourceId) series.sourceId = entry.sourceId;
    if (!series.posterPath && entry.posterPath) series.posterPath = entry.posterPath;
    if (!series.tmdbId && entry.tmdbId) series.tmdbId = entry.tmdbId;
    if (!series.mediaId && entry.mediaId) series.mediaId = entry.mediaId;
    if (!series.seasons.has(season)) series.seasons.set(season, []);
    series.seasons.get(season).push(entry);
  }

  return [...map.values()].map((series) => {
    const seasons = [...series.seasons.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([number, entries]) => ({
        number,
        entries: [...entries].sort(
          (a, b) => Number(a.episode) - Number(b.episode),
        ),
      }));
    const entries = seasons.flatMap((season) => season.entries);
    const onDisk = entries.filter(
      (entry) => entry.status === "completed" && entry.filePath,
    );
    return {
      ...series,
      seasons,
      entries,
      episodeCount: entries.length,
      onDiskCount: onDisk.length,
      size: onDisk.reduce((sum, entry) => sum + parseSize(entry.size), 0),
    };
  });
}

/**
 * The episodes of a season that have no entry at all. An episode that is
 * queued or downloading has an entry, so it is not missing.
 *
 * @param {Array<{number: number}>} seasonEpisodes the episodes the season has
 * @param {Array<object>} entries the download entries of that season
 */
export function missingEpisodes(seasonEpisodes, entries) {
  const known = new Set(
    (entries || []).map((entry) => Number(entry.episode)),
  );
  return (seasonEpisodes || []).filter(
    (episode) => Number.isInteger(episode?.number) && !known.has(episode.number),
  );
}

/** What a job of the season queue is doing, in the words the queue uses. */
export function jobState(job) {
  if (job?.status === "queued" && job.startAt) return "scheduled";
  return job?.status || "queued";
}

/** The jobs of the queue that still have work for one series. */
export function jobsOfSeries(jobs, series) {
  const id = series?.tmdbId || series?.mediaId || null;
  return (jobs || []).filter((job) => {
    if (!job || job.status === "done" || job.status === "cancelled") return false;
    if (id && job.tmdbId) return String(job.tmdbId) === String(id);
    return job.seriesName === series?.name;
  });
}

/**
 * A path short enough to read: whole folders at the start, the file at the
 * end, and never a word cut in half. "/home/me/Videos/…/The Long Night.mp4".
 */
export function truncatePath(text, max = 84) {
  const value = String(text || "");
  if (value.length <= max) return value;
  const lead = value.startsWith("/") ? "/" : "";
  const parts = value.split("/");
  const file = parts[parts.length - 1];
  const folders = parts.slice(value.startsWith("/") ? 1 : 0, -1);
  let head = "";
  for (const folder of folders) {
    const next = head ? `${head}/${folder}` : folder;
    if (next.length + file.length + 3 + lead.length > max) break;
    head = next;
  }
  return head ? `${lead}${head}/…/${file}` : `…/${file}`;
}
