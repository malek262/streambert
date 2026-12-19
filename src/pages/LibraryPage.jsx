import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import MediaCard from "../components/MediaCard";
import ContinueCard from "../components/ContinueCard";
import { EyeIcon, WatchedIcon, BookmarkFillIcon } from "../components/Icons";
import { useRatings, getRatingForItem } from "../utils/useRatings";
import { useMdblistRatings } from "../utils/mdblist";
import { isRestricted } from "../utils/ageRating";
import { storage, STORAGE_KEYS } from "../utils/storage";
import useHistoryGenres from "../utils/useHistoryGenres";
import useWatchedItems from "../utils/useWatchedItems";
import useSeasonCounts from "../utils/useSeasonCounts";
import { watchStateOfTitle } from "../utils/continueWatching.mjs";
import { formatRelative } from "../utils/relativeTime.mjs";
import {
  filterGroups,
  groupHistory,
  mediaKeyOf,
  progressKeyOf,
} from "../utils/historyGroup.mjs";

const TABS = ["watched", "history", "continue", "watchlist"];
const HISTORY_FILTERS = ["all", "series", "movies", "documentaries"];

export default function LibraryPage({
  apiKey,
  history,
  inProgress,
  saved,
  onChangeShortcut,
  onToggleSave,
  progress,
  onSelect,
  onOpenContinue,
  onClearHistory,
  watched,
  onMarkWatched,
  onMarkUnwatched,
  onRemoveHistoryGroup,
  onDismissContinue,
  watchedItems,
  onUnmarkWatchedGroup,
  onBrowse,
}) {
  const { t, i18n } = useTranslation();

  const [tab, setTab] = useState("history");
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  // Watched tab: type (all | series | movies) and state (all | completed | watching)
  const [watchedType, setWatchedType] = useState("all");
  const [watchedStatus, setWatchedStatus] = useState("all");
  const [confirmClear, setConfirmClear] = useState(false);
  const historyEnabled = storage.get(STORAGE_KEYS.HISTORY_ENABLED);
  const historyOff = historyEnabled === 0 || historyEnabled === false;
  const [sort, setSort] = useState(
    () => storage.get(STORAGE_KEYS.LIBRARY_SORT) || "manual",
  );

  useEffect(() => {
    const handler = (event) => setSort(event.detail);
    window.addEventListener("streambert:library-sort-changed", handler);
    return () => window.removeEventListener("streambert:library-sort-changed", handler);
  }, []);

  // ── History, grouped by title ───────────────────────────────────────────────
  const backfilledGenres = useHistoryGenres(history, apiKey);
  const enrichedHistory = useMemo(() => {
    if (!Object.keys(backfilledGenres).length) return history;
    return history.map((entry) => {
      if (entry.genres?.length) return entry;
      const genres = backfilledGenres[mediaKeyOf(entry)];
      return genres ? { ...entry, genres } : entry;
    });
  }, [history, backfilledGenres]);

  const groups = useMemo(() => groupHistory(enrichedHistory), [enrichedHistory]);
  const visibleGroups = useMemo(
    () => filterGroups(groups[filter] || [], query),
    [groups, filter, query],
  );

  const historyItems = useMemo(
    () => groups.all.map((group) => ({ id: group.id, media_type: group.media_type })),
    [groups],
  );
  const { ratings: historyRatings } = useMdblistRatings(historyItems);

  // ── Watched: everything that carries a watched flag ───────────────────────
  const watchedGroups = useWatchedItems(watched, watchedItems, history, apiKey);
  // A series is "completed" when every episode of every season is watched, so
  // the tab can separate finished shows from the ones still in progress.
  const watchedSeries = useMemo(
    () =>
      watchedGroups
        .filter((group) => group.media_type === "tv")
        .map((group) => ({ id: group.id, media_type: "tv" })),
    [watchedGroups],
  );
  const watchedCounts = useSeasonCounts(watchedSeries, apiKey);
  const watchedWithState = useMemo(
    () =>
      watchedGroups.map((group) => ({
        ...group,
        state: watchStateOfTitle(
          group.key,
          watched,
          watchedCounts[group.key] || null,
          progress,
        ),
      })),
    [watchedGroups, watched, watchedCounts, progress],
  );
  const watchedRatingItems = useMemo(
    () =>
      watchedGroups.map((group) => ({ id: group.id, media_type: group.media_type })),
    [watchedGroups],
  );
  const { ratings: watchedRatings } = useMdblistRatings(watchedRatingItems);

  // ── Ratings for every card on the page ────────────────────────────────────
  const gridItems = useMemo(() => [...inProgress, ...saved], [inProgress, saved]);
  const ratedItems = useMemo(
    () => [...gridItems, ...historyItems, ...watchedRatingItems],
    [gridItems, historyItems, watchedRatingItems],
  );
  const { ratingsMap, ageLimitSetting } = useRatings(ratedItems, apiKey);
  const { ratings: gridRatings } = useMdblistRatings(gridItems);

  /** Saved state for any card on the page, so the mark is on every grid. */
  const savedKeys = useMemo(
    () =>
      new Set(
        (saved || []).map(
          (item) => `${item.media_type === "tv" ? "tv" : "movie"}_${item.id}`,
        ),
      ),
    [saved],
  );
  const isSavedItem = useCallback(
    (item) => savedKeys.has(`${item.media_type === "tv" ? "tv" : "movie"}_${item.id}`),
    [savedKeys],
  );

  /** Furthest playback position of a title, for the in-progress bar. */
  const progressOf = useCallback(
    (mediaType, id) => {
      if (!progress) return 0;
      const base = `${mediaType === "tv" ? "tv" : "movie"}_${id}`;
      let best = progress[base] || 0;
      for (const [key, value] of Object.entries(progress)) {
        if (key.startsWith(`${base}_s`) && value > best) best = value;
      }
      return best;
    },
    [progress],
  );

  // The search box now works on every tab, not only History.
  const needle = query.trim().toLowerCase();
  const visibleWatched = useMemo(() => {
    return watchedWithState.filter((group) => {
      if (
        needle &&
        !String(group.title || "")
          .toLowerCase()
          .includes(needle)
      ) {
        return false;
      }
      if (watchedType === "series" && group.media_type !== "tv") return false;
      if (watchedType === "movies" && group.media_type !== "movie") return false;
      if (watchedStatus !== "all" && group.state !== watchedStatus) return false;
      return true;
    });
  }, [watchedWithState, needle, watchedType, watchedStatus]);

  const matchingTitles = watchedWithState.filter((group) =>
    String(group.title || "")
      .toLowerCase()
      .includes(needle),
  );
  const typePool = matchingTitles.filter(
    (group) => watchedStatus === "all" || group.state === watchedStatus,
  );
  const statusPool = matchingTitles.filter(
    (group) =>
      watchedType === "all" ||
      group.media_type === (watchedType === "series" ? "tv" : "movie"),
  );
  const watchedTypeCounts = {
    all: typePool.length,
    series: typePool.filter((group) => group.media_type === "tv").length,
    movies: typePool.filter((group) => group.media_type === "movie").length,
  };
  const watchedStatusCounts = {
    all: statusPool.length,
    completed: statusPool.filter((group) => group.state === "completed").length,
    watching: statusPool.filter((group) => group.state === "watching").length,
  };
  // A filter whose count drops to zero is hidden, so an active one that empties
  // falls back to "all" instead of leaving an unexplained empty grid.
  const watchedTypeEmpty = !watchedTypeCounts[watchedType];
  const watchedStatusEmpty = !watchedStatusCounts[watchedStatus];
  useEffect(() => {
    if (watchedType !== "all" && watchedTypeEmpty) setWatchedType("all");
  }, [watchedType, watchedTypeEmpty]);
  useEffect(() => {
    if (watchedStatus !== "all" && watchedStatusEmpty) setWatchedStatus("all");
  }, [watchedStatus, watchedStatusEmpty]);
  useEffect(() => {
    if (filter !== "all" && filterGroups(groups[filter] || [], query).length === 0) {
      setFilter("all");
    }
  }, [filter, groups, query]);
  const visibleSaved = useMemo(
    () =>
      needle
        ? saved.filter((item) =>
            String(item.title || item.name || "")
              .toLowerCase()
              .includes(needle),
          )
        : saved,
    [saved, needle],
  );
  const visibleContinue = useMemo(
    () =>
      needle
        ? inProgress.filter((item) =>
            String(item.title || item.name || "")
              .toLowerCase()
              .includes(needle),
          )
        : inProgress,
    [inProgress, needle],
  );

  const relative = useCallback(
    (value) => formatRelative(value, i18n.language),
    [i18n.language],
  );

  const emptyState = (titleKey, textKey, action) => (
    <div className="empty-state">
      <EyeIcon />
      <h3>{t(titleKey)}</h3>
      <p>{t(textKey)}</p>
      {action}
    </div>
  );

  const browseButton = onBrowse ? (
    <button className="btn btn-primary" onClick={onBrowse}>
      {t("library.browse")}
    </button>
  ) : null;

  // One line above every grid, so the three marks need no guesswork.
  const stateLegend = (
    <div className="library-legend">
      <span
        className="library-legend__item"
        title={t("mediaCard.watchedTitle", { defaultValue: "Watched" })}
      >
        <span className="card-watched-badge">
          <WatchedIcon size={18} />
        </span>
        {t("library.legendWatched", { defaultValue: "Watched" })}
      </span>
      <span
        className="library-legend__item"
        title={t("library.legendInProgress", { defaultValue: "In progress" })}
      >
        <span className="library-legend__bar">
          <span />
        </span>
        {t("library.legendInProgress", { defaultValue: "In progress" })}
      </span>
      <span className="library-legend__item" title={t("movie.saved")}>
        <span className="card-save-btn card-save-btn--on">
          <BookmarkFillIcon />
        </span>
        {t("library.legendSaved", { defaultValue: "Saved" })}
      </span>
    </div>
  );

  const renderHistoryCard = (group) => {
    const latest = group.entries[0];
    const isSeries = group.media_type === "tv";
    const meta = [
      group.year,
      isSeries ? t("common.series") : t("common.movie"),
      isSeries
        ? t("library.episodesWatchedShort", {
            count: group.episodeCount,
            defaultValue: "{{count}} ep watched",
          })
        : null,
      isSeries && latest.season != null && latest.episode != null
        ? t("library.lastEpisode", { season: latest.season, episode: latest.episode })
        : null,
      relative(group.lastWatchedAt),
    ]
      .filter(Boolean)
      .join(" · ");

    const rating = getRatingForItem(
      { id: group.id, media_type: group.media_type },
      ratingsMap,
    );

    return (
      <MediaCard
        key={group.key}
        item={{
          id: group.id,
          media_type: group.media_type,
          title: group.title,
          genres: group.genres,
          poster_path: group.poster_path,
          backdrop_path: group.backdrop_path,
          release_date: isSeries
            ? undefined
            : group.year
              ? `${group.year}-01-01`
              : undefined,
          first_air_date: isSeries && group.year ? `${group.year}-01-01` : undefined,
          vote_average: group.vote_average,
          season: latest.season,
          episode: latest.episode,
          episodeName: latest.episodeName,
        }}
        meta={meta}
        progress={progress[progressKeyOf(latest)] || 0}
        watched={watched}
        onMarkWatched={onMarkWatched}
        onMarkUnwatched={onMarkUnwatched}
        ageRating={rating.cert}
        restricted={isRestricted(rating.minAge, ageLimitSetting)}
        imdbRating={historyRatings[group.key]?.imdb?.value ?? null}
        onToggleSave={onToggleSave}
        isSaved={isSavedItem({ id: group.id, media_type: group.media_type })}
        onClick={() => onSelect({ ...latest, media_type: group.media_type })}
        onRemove={() => onRemoveHistoryGroup(group)}
        removeLabel={t("library.removeFromHistory")}
        menuItems={
          isSeries
            ? [
                {
                  label: t("library.openLatest"),
                  onClick: () => onSelect({ ...latest, media_type: group.media_type }),
                },
              ]
            : []
        }
      />
    );
  };

  const renderWatchedCard = (group) => {
    const isSeries = group.media_type === "tv";
    const meta = [
      group.year,
      isSeries ? t("common.series") : t("common.movie"),
      isSeries && group.episodeCount > 0 && !watched[group.key]
        ? t("library.episodesWatchedShort", {
            count: group.episodeCount,
            defaultValue: "{{count}} ep watched",
          })
        : null,
      isSeries && group.lastSeason != null && group.lastEpisode != null
        ? t("library.lastEpisode", {
            season: group.lastSeason,
            episode: group.lastEpisode,
          })
        : null,
      group.state === "completed" || group.state === "watching"
        ? t(`library.status.${group.state}`)
        : null,
      group.watchedAt ? relative(group.watchedAt) : null,
    ]
      .filter(Boolean)
      .join(" · ");

    const rating = getRatingForItem(
      { id: group.id, media_type: group.media_type },
      ratingsMap,
    );

    return (
      <MediaCard
        key={group.key}
        item={{
          id: group.id,
          media_type: group.media_type,
          title: group.title || t("library.untitled"),
          genres: group.genres || backfilledGenres[group.key],
          poster_path: group.poster_path,
          backdrop_path: group.backdrop_path,
          release_date: !isSeries && group.year ? `${group.year}-01-01` : undefined,
          first_air_date: isSeries && group.year ? `${group.year}-01-01` : undefined,
          vote_average: group.vote_average,
          season: group.lastSeason,
          episode: group.lastEpisode,
          episodeName: group.lastEpisodeName,
        }}
        meta={meta}
        watched={watched}
        progress={progressOf(group.media_type, group.id)}
        ageRating={rating.cert}
        restricted={isRestricted(rating.minAge, ageLimitSetting)}
        imdbRating={watchedRatings[group.key]?.imdb?.value ?? null}
        onToggleSave={onToggleSave}
        isSaved={isSavedItem({ id: group.id, media_type: group.media_type })}
        onClick={() =>
          onSelect({
            id: group.id,
            media_type: group.media_type,
            title: group.title,
            poster_path: group.poster_path,
            season: group.lastSeason,
            episode: group.lastEpisode,
            episodeName: group.lastEpisodeName,
          })
        }
        menuItems={[
          {
            label: t("library.markUnwatched"),
            onClick: () => onUnmarkWatchedGroup(group),
          },
        ]}
      />
    );
  };

  const renderWatchlistCard = (item) => {
    const type = item.media_type === "tv" ? "tv" : "movie";
    const key = `${type}_${item.id}`;
    const rating = getRatingForItem(item, ratingsMap);
    const meta = [
      item.year,
      type === "tv" ? t("common.series") : t("common.movie"),
      item.addedAt ? relative(item.addedAt) : null,
    ]
      .filter(Boolean)
      .join(" · ");
    return (
      <MediaCard
        key={key}
        item={item}
        meta={meta}
        watched={watched}
        onMarkWatched={onMarkWatched}
        onMarkUnwatched={onMarkUnwatched}
        ageRating={rating.cert}
        restricted={isRestricted(rating.minAge, ageLimitSetting)}
        imdbRating={gridRatings[key]?.imdb?.value ?? null}
        onToggleSave={onToggleSave}
        isSaved
        menuItems={[
          {
            label: t(item.sidebarHidden ? "sidebar.pin" : "sidebar.unpin"),
            onClick: () => onChangeShortcut(item, !!item.sidebarHidden),
          },
        ]}
        onClick={() => onSelect(item)}
      />
    );
  };

  const filtered = query.trim() !== "" || filter !== "all";

  return (
    <div className="fade-in library">
      <div className="library-toolbar">
        <div className="library-toolbar__row">
          <h1 className="library-title">{t("library.title")}</h1>
          <div className="library-tabs" role="tablist">
            {TABS.map((id) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                className={`library-tab${tab === id ? " library-tab--active" : ""}`}
                onClick={() => {
                  setTab(id);
                  setConfirmClear(false);
                }}
              >
                {t(`library.tabs.${id}`)}
                <span className="library-tab__count">
                  {id === "watched"
                    ? watchedGroups.length
                    : id === "history"
                      ? groups.all.length
                      : id === "continue"
                        ? inProgress.length
                        : saved.length}
                </span>
              </button>
            ))}
          </div>
        </div>

        {tab === "watched" && (
          <div className="library-toolbar__row library-toolbar__row--filters">
            <div
              className="history-filters"
              role="group"
              aria-label={t("library.typeLabel")}
            >
              <span className="library-filter-label">{t("library.typeLabel")}</span>
              {["all", "series", "movies"]
                .filter((id) => watchedTypeCounts[id] > 0)
                .map((id) => (
                  <button
                    key={id}
                    type="button"
                    className={`history-filter${watchedType === id ? " history-filter--active" : ""}`}
                    onClick={() => setWatchedType(id)}
                    aria-pressed={watchedType === id}
                  >
                    {t(`library.filters.${id}`)}
                    <span className="history-filter__count">
                      {watchedTypeCounts[id]}
                    </span>
                  </button>
                ))}
            </div>
            <div
              className="history-filters"
              role="group"
              aria-label={t("library.statusLabel")}
            >
              <span className="library-filter-label">{t("library.statusLabel")}</span>
              {["all", "completed", "watching"]
                .filter((id) => watchedStatusCounts[id] > 0)
                .map((id) => (
                  <button
                    key={id}
                    type="button"
                    className={`history-filter${watchedStatus === id ? " history-filter--active" : ""}`}
                    onClick={() => setWatchedStatus(id)}
                    aria-pressed={watchedStatus === id}
                  >
                    {t(`library.status.${id}`)}
                    <span className="history-filter__count">
                      {watchedStatusCounts[id]}
                    </span>
                  </button>
                ))}
            </div>
          </div>
        )}

        <div className="library-toolbar__row library-toolbar__row--filters">
          {tab === "history" ? (
            <div
              className="history-filters"
              role="group"
              aria-label={t("library.typeLabel")}
            >
              <span className="library-filter-label">{t("library.typeLabel")}</span>
              {HISTORY_FILTERS.filter(
                (id) => filterGroups(groups[id], query).length > 0,
              ).map((id) => (
                <button
                  key={id}
                  type="button"
                  className={`history-filter${filter === id ? " history-filter--active" : ""}`}
                  onClick={() => setFilter(id)}
                  aria-pressed={filter === id}
                >
                  {t(`library.filters.${id}`)}
                  <span className="history-filter__count">
                    {filterGroups(groups[id], query).length}
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <div />
          )}
          <div className="library-toolbar__actions">
            <input
              className="history-search"
              type="search"
              aria-label={t("library.searchAll")}
              value={query}
              placeholder={t("library.searchAll")}
              onChange={(event) => setQuery(event.target.value)}
            />
            {tab === "history" &&
              onClearHistory &&
              groups.all.length > 0 &&
              (confirmClear ? (
                <span className="library-confirm">
                  <span className="library-confirm__text">
                    {t("library.clearHistoryConfirm")}
                  </span>
                  <button
                    className="btn btn-danger"
                    onClick={() => {
                      setConfirmClear(false);
                      onClearHistory();
                    }}
                  >
                    {t("common.confirm")}
                  </button>
                  <button
                    className="btn btn-secondary"
                    onClick={() => setConfirmClear(false)}
                  >
                    {t("common.cancel")}
                  </button>
                </span>
              ) : (
                <span className="library-danger">
                  <button
                    className="btn btn-danger"
                    onClick={() => setConfirmClear(true)}
                  >
                    {t("library.clearHistory")}
                  </button>
                </span>
              ))}
          </div>
        </div>
      </div>

      {tab === "watched" && (
        <div className="library-section">
          {visibleWatched.length === 0 ? (
            needle ? (
              <div className="empty-state">
                <h3>{t("library.noMatches")}</h3>
                <button className="link-button" onClick={() => setQuery("")}>
                  {t("library.clearFilters")}
                </button>
              </div>
            ) : (
              emptyState(
                "library.empty.watched.title",
                "library.empty.watched.text",
                browseButton,
              )
            )
          ) : (
            <>
              {stateLegend}
              <div className="library-grid">
                {visibleWatched.map(renderWatchedCard)}
              </div>
            </>
          )}
        </div>
      )}

      {tab === "history" && (
        <div className="library-section">
          {historyOff && (
            <div className="library-section-note">{t("library.historyDisabled")}</div>
          )}
          {visibleGroups.length === 0 ? (
            filtered ? (
              <div className="empty-state">
                <h3>{t("library.noMatches")}</h3>
                <button
                  className="link-button"
                  onClick={() => {
                    setQuery("");
                    setFilter("all");
                  }}
                >
                  {t("library.clearFilters")}
                </button>
              </div>
            ) : (
              emptyState(
                "library.empty.history.title",
                "library.empty.history.text",
                browseButton,
              )
            )
          ) : (
            <>
              {stateLegend}
              <div className="library-grid">{visibleGroups.map(renderHistoryCard)}</div>
            </>
          )}
        </div>
      )}

      {tab === "continue" && (
        <div className="library-section">
          {visibleContinue.length === 0 ? (
            emptyState(
              "library.empty.continue.title",
              "library.empty.continue.text",
              browseButton,
            )
          ) : (
            <>
              {stateLegend}
              <div className="library-grid library-grid--wide">
                {visibleContinue.map((item) => (
                  <ContinueCard
                    key={item._pk || `${item.media_type}_${item.id}`}
                    item={item}
                    progress={progress[item._pk] || 0}
                    next={item._next || null}
                    onClick={() => (onOpenContinue || onSelect)(item)}
                    onRemove={onDismissContinue}
                    isSaved={isSavedItem(item)}
                    onToggleSave={onToggleSave}
                  />
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {tab === "watchlist" && (
        <div className="library-section">
          {visibleSaved.length === 0 ? (
            emptyState(
              "library.empty.watchlist.title",
              "library.empty.watchlist.text",
              browseButton,
            )
          ) : (
            <>
              {sort !== "manual" && (
                <div className="library-section-note">{t(`library.sort.${sort}`)}</div>
              )}
              {stateLegend}
              <div className="library-grid">
                {visibleSaved.map(renderWatchlistCard)}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
