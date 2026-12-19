import { memo, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import i18n from "../i18n";
import { fetchArabicTitles, imgUrl, tmdbFetch } from "../utils/api";
import { storage } from "../utils/storage";
import { sourceResolver } from "../utils/playerSources.mjs";
import {
  seasonFallbacks,
  seasonSourceGroups,
} from "../utils/seasonSources.mjs";
import {
  fileExtension,
  fileName,
  formatBytes,
  languageLabel,
  missingEpisodes,
} from "../utils/downloadSeries.mjs";
import DetailBackdrop from "./DetailBackdrop";
import {
  BackIcon,
  DownloadIcon,
  FolderIcon,
  PauseIcon,
  PlayIcon,
  PlayOutlineIcon,
  SubtitlesIcon,
  TrashIcon,
  TVIcon,
} from "./Icons";

const EMPTY_SET = new Set();

const STATUS_KEY = {
  downloading: "downloads.status.downloading",
  queued: "downloads.status.queued",
  paused: "downloads.status.paused",
  error: "downloads.status.error",
  interrupted: "downloads.status.interrupted",
};

const pad2 = (value) => String(value).padStart(2, "0");

const airDate = (value) => {
  if (!value) return "";
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(i18n.language, {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date);
};

/**
 * One series in the library, as a page of its own: what is on disk, what is
 * still missing, and the way to fetch the rest.
 */
export default function SeriesPage({
  series,
  apiKey,
  downloadPath,
  onBack,
  onOpenSubtitles,
  onDelete,
  onQueued,
}) {
  const { t } = useTranslation();
  const [details, setDetails] = useState(null);
  const [seasonEpisodes, setSeasonEpisodes] = useState({});
  const [tab, setTab] = useState("all");
  const [picked, setPicked] = useState({});
  const [sourceId, setSourceId] = useState("");
  const [tryOthers, setTryOthers] = useState(true);
  const [note, setNote] = useState(null);
  const [busySeason, setBusySeason] = useState(null);
  const [goneFiles, setGoneFiles] = useState({});
  const missingRef = useRef(null);

  const groups = useMemo(() => seasonSourceGroups(), []);
  const hasMetadata = Boolean(apiKey && series.tmdbId);
  const liveEntries = series.entries.filter(
    (entry) => entry.status !== "completed",
  );

  useEffect(() => {
    if (sourceId) return;
    const usable = groups.flatMap((group) => group.sources);
    const preferred = usable.find((source) => source.id === series.sourceId);
    setSourceId((preferred || usable[0])?.id || "");
  }, [groups, series.sourceId, sourceId]);

  useEffect(() => {
    if (!hasMetadata) return undefined;
    let cancelled = false;
    tmdbFetch(`/tv/${series.tmdbId}`, apiKey)
      .then((data) => {
        if (!cancelled) setDetails(data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [apiKey, hasMetadata, series.tmdbId]);

  const seasonNumbers = useMemo(() => {
    const fromDetails = (details?.seasons || [])
      .map((season) => Number(season.season_number))
      .filter((number) => Number.isInteger(number) && number > 0);
    const fromLibrary = series.seasons.map((season) => season.number);
    return [...new Set([...fromLibrary, ...fromDetails])].sort((a, b) => a - b);
  }, [details, series.seasons]);

  // The episode lists of the seasons on disk, plus the one being looked at.
  const wantedSeasons = useMemo(() => {
    const numbers = series.seasons.map((season) => season.number);
    if (tab !== "all") numbers.push(Number(tab));
    return [...new Set(numbers)];
  }, [series.seasons, tab]);

  useEffect(() => {
    if (!hasMetadata) return undefined;
    const pending = wantedSeasons.filter(
      (number) => seasonEpisodes[number] === undefined,
    );
    if (!pending.length) return undefined;
    let cancelled = false;
    for (const number of pending) {
      tmdbFetch(`/tv/${series.tmdbId}/season/${number}`, apiKey)
        .then((data) => {
          if (cancelled) return;
          const episodes = (data?.episodes || [])
            .map((episode) => ({
              number: Number(episode.episode_number),
              name: episode.name || "",
              airDate: episode.air_date || "",
            }))
            .filter(
              (episode) =>
                Number.isInteger(episode.number) && episode.number > 0,
            );
          setSeasonEpisodes((current) => ({ ...current, [number]: episodes }));
        })
        .catch(() => {
          if (!cancelled) {
            setSeasonEpisodes((current) => ({ ...current, [number]: [] }));
          }
        });
    }
    return () => {
      cancelled = true;
    };
  }, [apiKey, hasMetadata, series.tmdbId, wantedSeasons, seasonEpisodes]);

  // The table is the episodes on disk; one that is still coming is shown
  // above it, in its own strip.
  const rows = useMemo(() => {
    const seasons =
      tab === "all"
        ? series.seasons
        : series.seasons.filter((season) => season.number === Number(tab));
    return seasons.flatMap((season) =>
      season.entries
        .filter((entry) => entry.status === "completed")
        .map((entry, index) => ({
          entry,
          season: season.number,
          firstOfSeason: index === 0,
        })),
    );
  }, [series.seasons, tab]);

  const liveRows = useMemo(() => {
    const seasons =
      tab === "all"
        ? series.seasons
        : series.seasons.filter((season) => season.number === Number(tab));
    return seasons.flatMap((season) =>
      season.entries
        .filter((entry) => entry.status !== "completed")
        .map((entry) => ({ entry, season: season.number })),
    );
  }, [series.seasons, tab]);

  const episodeNames = useMemo(() => {
    const map = new Map();
    for (const [number, episodes] of Object.entries(seasonEpisodes)) {
      for (const episode of episodes) {
        map.set(`${number}:${episode.number}`, episode.name);
      }
    }
    return map;
  }, [seasonEpisodes]);

  // A file can be deleted outside the app; the row says so instead of
  // offering a player that would fail.
  useEffect(() => {
    const targets = rows
      .map((row) => row.entry)
      .filter(
        (entry) => entry.filePath && goneFiles[entry.id] === undefined,
      );
    if (!targets.length) return undefined;
    let cancelled = false;
    (async () => {
      for (const entry of targets) {
        const exists = await window.electron
          .fileExists(entry.filePath)
          .catch(() => true);
        if (cancelled) return;
        if (!exists) {
          setGoneFiles((current) => ({ ...current, [entry.id]: true }));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [rows, goneFiles]);

  const missingBlocks = useMemo(() => {
    const numbers =
      tab === "all"
        ? series.seasons.map((season) => season.number)
        : [Number(tab)];
    return numbers
      .map((number) => {
        const list = seasonEpisodes[number];
        if (!list) return null;
        const entries =
          series.seasons.find((season) => season.number === number)?.entries ||
          [];
        const missing = missingEpisodes(list, entries);
        return { number, missing, total: list.length };
      })
      .filter(Boolean);
  }, [tab, series.seasons, seasonEpisodes]);

  const missingTotal = missingBlocks.reduce(
    (sum, block) => sum + block.missing.length,
    0,
  );

  const pickedFor = (number) => picked[number] || EMPTY_SET;

  const selectedTotal = missingBlocks.reduce(
    (sum, block) =>
      sum +
      block.missing.filter((episode) =>
        pickedFor(block.number).has(episode.number),
      ).length,
    0,
  );

  const toggleEpisode = (seasonNumber, episodeNumber) => {
    setPicked((current) => {
      const next = new Set(current[seasonNumber] || []);
      if (next.has(episodeNumber)) next.delete(episodeNumber);
      else next.add(episodeNumber);
      return { ...current, [seasonNumber]: next };
    });
  };

  const pickAll = (seasonNumber, episodes) =>
    setPicked((current) => ({
      ...current,
      [seasonNumber]: new Set(episodes.map((episode) => episode.number)),
    }));

  const pickNone = (seasonNumber) =>
    setPicked((current) => ({ ...current, [seasonNumber]: new Set() }));

  const queue = async (seasonNumber, episodes, parked) => {
    const folder = downloadPath || storage.get("downloadPath") || "";
    if (!folder) {
      setNote({ ok: false, text: t("seasonDownload.pickFolderFirst") });
      return false;
    }
    const resolver = sourceResolver(sourceId);
    if (!sourceId || !resolver) {
      setNote({ ok: false, text: t("seasonDownload.noSource") });
      return false;
    }
    setBusySeason(seasonNumber);
    setNote(null);
    try {
      // These providers index a show under the name its own audience uses.
      const altTitles =
        resolver === "arabic" && hasMetadata
          ? await fetchArabicTitles("tv", series.tmdbId, apiKey).catch(() => [])
          : [];
      const res = await window.electron.startSeasonDownload({
        sourceId,
        resolver,
        tmdbId: series.tmdbId,
        mediaId: series.mediaId || series.tmdbId,
        title: series.name,
        originalTitle: details?.original_name || series.name,
        altTitles,
        year: (details?.first_air_date || "").slice(0, 4) || null,
        season: seasonNumber,
        episodes,
        fallbacks: tryOthers ? seasonFallbacks(groups, sourceId) : [],
        downloadPath: folder,
        subtitles: true,
        subtitleLang: "ar",
        originalAudioOnly: resolver === "embedwave",
        posterPath: series.posterPath || details?.poster_path || null,
        paused: parked,
      });
      if (!res?.ok) {
        setNote({ ok: false, text: res?.error || t("seasonDownload.failed") });
        return false;
      }
      setNote({
        ok: true,
        text: parked
          ? t("seasonDownload.parked", { count: episodes.length })
          : t("seasonDownload.queued", { count: episodes.length }),
      });
      onQueued?.(episodes.length);
      return true;
    } catch (error) {
      setNote({ ok: false, text: error?.message || t("seasonDownload.failed") });
      return false;
    } finally {
      setBusySeason(null);
    }
  };

  const queueMissing = async (choose, parked) => {
    for (const block of missingBlocks) {
      const episodes = choose(block).map((episode) => episode.number);
      if (!episodes.length) continue;
      const ok = await queue(block.number, episodes, parked);
      if (!ok) return;
    }
  };

  const selectedOf = (block) =>
    block.missing.filter((episode) =>
      pickedFor(block.number).has(episode.number),
    );

  const poster = series.posterPath || details?.poster_path || null;
  const backdrop = details?.backdrop_path || null;
  const year = (details?.first_air_date || "").slice(0, 4);
  const firstFile = series.entries.find(
    (entry) => entry.status === "completed" && entry.filePath,
  );

  return (
    <div className="fade-in dl-series-page">
      <div className="detail-hero dl-series-page__hero">
        {backdrop && (
          <DetailBackdrop
            path={backdrop}
            backdrops={details?.images?.backdrops}
          />
        )}
        <div className="detail-gradient" />
        <button className="detail-back" onClick={onBack}>
          <BackIcon /> {t("seriesPage.back")}
        </button>
        <div className="detail-content">
          <div className="detail-poster">
            {poster ? (
              <img src={imgUrl(poster)} alt="" loading="lazy" />
            ) : (
              <div className="dl-series-page__no-poster">
                <TVIcon />
              </div>
            )}
          </div>
          <div className="detail-info">
            <h1 className="detail-title">{series.name}</h1>
            <div className="detail-meta">
              {year && <span>{year}</span>}
              <span>{t("tv.seasonCount", { count: seasonNumbers.length })}</span>
              <span>
                {t("seriesCards.episodeCount", { count: series.onDiskCount })}
              </span>
              {series.size > 0 && <span>{formatBytes(series.size)}</span>}
              {liveEntries.length > 0 && (
                <span className="dl-chip dl-chip--live">
                  <span className="dl-chip__dot" />
                  {t("seriesPage.downloadingCount", {
                    count: liveEntries.length,
                  })}
                </span>
              )}
            </div>
            <div className="detail-actions">
              {firstFile && (
                <button
                  className="btn btn-ghost btn--sm"
                  onClick={() => window.electron.showInFolder(firstFile.filePath)}
                >
                  <FolderIcon /> {t("seriesPage.openFolder")}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="dl-series-page__tabs">
        <div className="library-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "all"}
            className={`library-tab${tab === "all" ? " library-tab--active" : ""}`}
            onClick={() => setTab("all")}
          >
            {t("seriesPage.allSeasons")}
            <span
              className="library-tab__count"
              title={t("seriesPage.downloadedTitle", {
                count: series.onDiskCount,
              })}
            >
              {series.onDiskCount}
            </span>
          </button>
          {seasonNumbers.map((number) => {
            const count =
              series.seasons
                .find((season) => season.number === number)
                ?.entries.filter((entry) => entry.status === "completed")
                .length || 0;
            return (
              <button
                key={number}
                type="button"
                role="tab"
                aria-selected={tab === number}
                className={`library-tab${tab === number ? " library-tab--active" : ""}`}
                onClick={() => setTab(number)}
              >
                {t("tv.episodes.season", { number })}
                <span
                  className="library-tab__count"
                  title={t("seriesPage.downloadedTitle", { count })}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="section dl-series-page__section">
        <div className="settings-section-title dl-section-title">
          {t("seriesPage.episodes")}
          <span className="library-tab__count">{rows.length}</span>
        </div>

        {liveRows.length > 0 && (
          <div className="dl-live">
            <div className="dl-live__title">{t("seriesPage.inProgressTitle")}</div>
            {liveRows.map(({ entry, season }) => (
              <LiveRow
                key={entry.id}
                entry={entry}
                name={episodeNames.get(`${season}:${entry.episode}`)}
              />
            ))}
          </div>
        )}

        {rows.length === 0 ? (
          <div className="dl-page__empty-text">{t("seriesPage.noEpisodes")}</div>
        ) : (
          <div className="dl-table-wrap">
            <table className="dl-table">
              <colgroup>
                <col className="dl-table__col-season" />
                <col className="dl-table__col-episode" />
                <col className="dl-table__col-type" />
                <col className="dl-table__col-size" />
                <col className="dl-table__col-subtitle" />
                <col className="dl-table__col-actions" />
              </colgroup>
              <thead>
                <tr>
                  <th scope="col">{t("seriesPage.columns.season")}</th>
                  <th scope="col">{t("seriesPage.columns.episode")}</th>
                  <th scope="col">{t("seriesPage.columns.type")}</th>
                  <th scope="col" className="dl-table__size-head">
                    {t("seriesPage.columns.size")}
                  </th>
                  <th scope="col">{t("seriesPage.columns.subtitle")}</th>
                  <th scope="col" className="dl-table__actions-head">
                    {t("seriesPage.columns.actions")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ entry, season, firstOfSeason }) => (
                  <EpisodeRow
                    key={entry.id}
                    entry={entry}
                    season={season}
                    firstOfSeason={firstOfSeason}
                    name={episodeNames.get(`${season}:${entry.episode}`)}
                    gone={Boolean(goneFiles[entry.id])}
                    onOpenSubtitles={onOpenSubtitles}
                    onDelete={onDelete}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="section dl-series-page__section" ref={missingRef}>
        <div className="settings-section-title dl-section-title">
          {t("seriesPage.missing")}
          {missingTotal > 0 && (
            <span className="library-tab__count">{missingTotal}</span>
          )}
        </div>

        {!hasMetadata ? (
          <div className="dl-page__empty-text">{t("seriesCards.noMetadata")}</div>
        ) : missingBlocks.length === 0 ? (
          <div className="dl-page__empty-text">
            {t("seriesPage.loadingEpisodes")}
          </div>
        ) : (
          <>
            <div className="dl-missing__source">
              <label className="dl-missing__field">
                <span className="dl-missing__label">
                  {t("seasonDownload.source")}
                </span>
                <select
                  className="db-input"
                  value={sourceId}
                  onChange={(event) => setSourceId(event.target.value)}
                >
                  {groups.map((group) => (
                    <optgroup
                      key={group.id}
                      label={t(`sources.groups.${group.id}`, group.label)}
                    >
                      {group.sources.map((source) => (
                        <option key={source.id} value={source.id}>
                          {source.label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </label>
              <label className="dl-missing__check">
                <input
                  type="checkbox"
                  checked={tryOthers}
                  onChange={(event) => setTryOthers(event.target.checked)}
                />
                {t("seriesPage.fallbacks")}
              </label>
              {missingTotal > 0 && (
                <button
                  className="btn btn-primary btn--sm dl-missing__cta-btn"
                  disabled={busySeason !== null}
                  onClick={() => queueMissing((block) => block.missing, false)}
                >
                  <DownloadIcon />{" "}
                  {t("seriesPage.downloadAllMissing", { count: missingTotal })}
                </button>
              )}
            </div>

            <p className="dl-missing__select-hint">
              {t("seriesPage.selectHint")}
            </p>

            {note && (
              <div className={note.ok ? "dl-series-page__note" : "download-error"}>
                {note.text}
              </div>
            )}

            {selectedTotal > 0 && (
              <div className="dl-missing__bar">
                <span className="dl-missing__bar-count">
                  {t("seriesPage.selectedCount", { count: selectedTotal })}
                </span>
                <button
                  className="btn btn-primary btn--sm dl-missing__cta-btn"
                  disabled={busySeason !== null}
                  onClick={() => queueMissing(selectedOf, false)}
                >
                  <DownloadIcon />{" "}
                  {t("seriesPage.downloadSelected", { count: selectedTotal })}
                </button>
                <button
                  className="btn btn-ghost btn--sm"
                  disabled={busySeason !== null}
                  title={t("seasonDownload.parkTitle")}
                  onClick={() => queueMissing(selectedOf, true)}
                >
                  {t("seriesPage.queueSelected", { count: selectedTotal })}
                </button>
                <button
                  className="btn btn-ghost btn--sm"
                  onClick={() => setPicked({})}
                >
                  {t("seasonDownload.selectNone")}
                </button>
              </div>
            )}

            {missingBlocks.map((block) => (
              <MissingSeason
                key={block.number}
                block={block}
                picked={pickedFor(block.number)}
                busy={busySeason === block.number}
                onToggle={toggleEpisode}
                onAll={pickAll}
                onNone={pickNone}
                onQueue={queue}
              />
            ))}
          </>
        )}
      </div>
    </div>
  );
}

/** One episode that is still coming: its progress and a way to pause it. */
const LiveRow = memo(function LiveRow({ entry, name }) {
  const { t } = useTranslation();
  const paused = entry.status === "paused";
  const downloading = entry.status === "downloading";

  return (
    <div className="dl-live__row">
      <span className="dl-table__code dl-table__code--num">
        E{pad2(entry.episode)}
      </span>
      <span className="dl-live__name" title={name || entry.name}>
        {name || entry.name}
      </span>
      <span className="dl-chip dl-chip--live">
        <span className="dl-chip__dot" />
        {STATUS_KEY[entry.status] ? t(STATUS_KEY[entry.status]) : entry.status}
        {downloading && entry.progress
          ? ` ${Math.round(entry.progress)}%`
          : ""}
      </span>
      <span className="dl-live__size">{entry.size || "—"}</span>
      <span className="dl-live__bar">
        <span style={{ width: `${Math.min(entry.progress || 0, 100)}%` }} />
      </span>
      <button
        className="icon-btn"
        title={paused ? t("downloads.resume") : t("downloads.pause")}
        disabled={!downloading && !paused}
        onClick={() =>
          paused
            ? window.electron.resumeDownload({ id: entry.id })
            : window.electron.pauseDownload({ id: entry.id })
        }
      >
        {paused ? <PlayIcon /> : <PauseIcon />}
      </button>
    </div>
  );
});

/** One row of the table: an episode, what it is on disk, and what can be done. */
const EpisodeRow = memo(function EpisodeRow({
  entry,
  season,
  firstOfSeason,
  name,
  gone,
  onOpenSubtitles,
  onDelete,
}) {
  const { t } = useTranslation();
  const subtitles = entry.subtitlePaths || [];
  const languages = [
    ...new Set(
      subtitles
        .map((subtitle) => languageLabel(subtitle.lang, i18n.language))
        .filter(Boolean),
    ),
  ];
  const canPlay = Boolean(entry.filePath && !gone);

  return (
    <tr className={firstOfSeason ? "dl-table__row--group" : undefined}>
      <td className={`dl-table__code${firstOfSeason ? "" : " dl-table__code--dim"}`}>
        S{pad2(season)}
      </td>
      <td>
        <span className="dl-table__code dl-table__code--num">
          E{pad2(entry.episode)}
        </span>
        {name && (
          <span className="dl-table__name" title={name}>
            {name}
          </span>
        )}
      </td>
      <td>
        {gone ? (
          <span className="dl-status dl-status--missing">
            {t("downloads.fileMissing")}
          </span>
        ) : (
          <span className="dl-table__type">
            {fileExtension(entry.filePath) || "—"}
          </span>
        )}
      </td>
      <td className="dl-table__size">{entry.size || "—"}</td>
      <td>
        {subtitles.length === 0 ? (
          <span className="dl-table__none">{t("seriesPage.noSubtitleFile")}</span>
        ) : (
          <span className="dl-table__sub">
            <span className="dl-table__sub-lang">{languages.join(", ")}</span>
            <span className="dl-table__sub-files">
              <span
                className="dl-table__sub-file"
                title={subtitles.map((subtitle) => subtitle.path).join("\n")}
              >
                {fileName(subtitles[0].path)}
              </span>
              {subtitles.length > 1 && (
                <span
                  className="dl-table__sub-more"
                  title={subtitles
                    .slice(1)
                    .map((subtitle) => subtitle.path)
                    .join("\n")}
                >
                  {t("seriesPage.moreFiles", { count: subtitles.length - 1 })}
                </span>
              )}
            </span>
          </span>
        )}
      </td>
      <td className="dl-table__actions-cell">
        <span className="dl-table__actions">
          <button
            className="icon-btn"
            title={t("downloads.watch")}
            aria-label={t("downloads.watch")}
            disabled={!canPlay}
            onClick={() =>
              window.electron.openPathAtTime(entry.filePath, 0, subtitles)
            }
          >
            <PlayOutlineIcon />
          </button>
          <button
            className="icon-btn"
            title={t("downloads.showInFolder")}
            aria-label={t("downloads.showInFolder")}
            disabled={!entry.filePath}
            onClick={() => window.electron.showInFolder(entry.filePath)}
          >
            <FolderIcon />
          </button>
          <button
            className="icon-btn dl-table__delete"
            title={t("downloads.remove")}
            aria-label={t("downloads.remove")}
            disabled={!onDelete}
            onClick={() => onDelete?.(entry)}
          >
            <TrashIcon />
          </button>
          <button
            className="btn btn-ghost btn--sm dl-table__sub-btn"
            title={t("seriesPage.searchSubtitle")}
            disabled={!entry.tmdbId || !onOpenSubtitles}
            onClick={() => onOpenSubtitles?.(entry)}
          >
            <SubtitlesIcon size={14} /> {t("seriesPage.searchSubtitle")}
          </button>
        </span>
      </td>
    </tr>
  );
});

/** One season of the missing episodes: every row can be fetched on its own. */
const MissingSeason = memo(function MissingSeason({
  block,
  picked,
  busy,
  onToggle,
  onAll,
  onNone,
  onQueue,
}) {
  const { t } = useTranslation();
  const chosen = block.missing
    .filter((episode) => picked.has(episode.number))
    .map((episode) => episode.number);
  const allPicked = chosen.length === block.missing.length;

  return (
    <div className="dl-missing">
      <div className="dl-missing__head">
        {block.missing.length > 0 && (
          <input
            type="checkbox"
            className="dl-missing__all"
            aria-label={t("seriesPage.selectSeason")}
            checked={allPicked}
            ref={(element) => {
              if (element) {
                element.indeterminate = !allPicked && chosen.length > 0;
              }
            }}
            onChange={() =>
              allPicked
                ? onNone(block.number)
                : onAll(block.number, block.missing)
            }
          />
        )}
        <span className="dl-missing__title">
          {t("tv.episodes.season", { number: block.number })}
        </span>
        <span className="dl-missing__count">
          {t("seriesPage.missingCount", { missing: block.missing.length })}
        </span>
      </div>

      {block.missing.length === 0 ? (
        <div className="dl-page__empty-text">{t("seriesCards.nothingMissing")}</div>
      ) : (
        <>
          <div className="dl-missing__cols">
            <span />
            <span>{t("seriesPage.columns.episode")}</span>
            <span />
            <span className="dl-missing__col-air">
              {t("seriesPage.airDate")}
            </span>
            <span />
          </div>
          <div className="dl-missing__list">
            {block.missing.map((episode) => {
              const on = picked.has(episode.number);
              return (
                <div
                  key={episode.number}
                  className={`dl-missing__item${on ? " dl-missing__item--on" : ""}`}
                >
                  <input
                    type="checkbox"
                    className="dl-missing__box"
                    checked={on}
                    aria-label={t("seriesPage.episodeNumber", {
                      number: episode.number,
                    })}
                    onChange={() => onToggle(block.number, episode.number)}
                  />
                  <span className="dl-missing__num">E{pad2(episode.number)}</span>
                  <span className="dl-missing__name" title={episode.name}>
                    {episode.name ||
                      t("seriesPage.episodeNumber", { number: episode.number })}
                  </span>
                  <span className="dl-missing__air">
                    {airDate(episode.airDate)}
                  </span>
                  <button
                    className="btn btn-ghost btn--sm dl-missing__row-btn"
                    disabled={busy}
                    title={t("seriesPage.downloadThis")}
                    onClick={() => onQueue(block.number, [episode.number], false)}
                  >
                    <DownloadIcon /> {t("seriesPage.download")}
                  </button>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
});
