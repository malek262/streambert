import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import MediaCard from "../components/MediaCard";
import { imgUrl } from "../utils/api";
import { EyeIcon, WatchedIcon, ChevronRightIcon } from "../components/Icons";
import { ImdbIcon, TmdbIcon } from "../components/BrandIcons";
import { useRatings, getRatingForItem } from "../utils/useRatings";
import { useMdblistRatings } from "../utils/mdblist";
import { isRestricted } from "../utils/ageRating";
import { storage, STORAGE_KEYS } from "../utils/storage";
import useHistoryGenres from "../utils/useHistoryGenres";
import {
  filterGroups,
  groupHistory,
  mediaKeyOf,
  progressKeyOf,
  seasonProgress,
} from "../utils/historyGroup.mjs";

const TABS = ["history", "continue", "watchlist"];
const HISTORY_FILTERS = ["all", "series", "movies", "documentaries"];

export default function LibraryPage({
  apiKey,
  history,
  inProgress,
  saved,
  progress,
  onSelect,
  watched,
  onMarkWatched,
  onMarkUnwatched,
  onRemoveHistory,
  onRemoveHistoryGroup,
  onDismissContinue,
}) {
  const { t, i18n } = useTranslation();

  const [tab, setTab] = useState("history");
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(() => new Set());
  const [sort, setSort] = useState(
    () => storage.get(STORAGE_KEYS.LIBRARY_SORT) || "manual",
  );

  useEffect(() => {
    const handler = (e) => setSort(e.detail);
    window.addEventListener("streambert:library-sort-changed", handler);
    return () =>
      window.removeEventListener("streambert:library-sort-changed", handler);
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

  // ── Ratings for the card grids ─────────────────────────────────────────────
  const gridItems = useMemo(() => [...inProgress, ...saved], [inProgress, saved]);
  const { ratingsMap, ageLimitSetting } = useRatings(gridItems, apiKey);
  const { ratings: gridRatings } = useMdblistRatings(gridItems);

  const getRating = useCallback(
    (item) => getRatingForItem(item, ratingsMap),
    [ratingsMap],
  );

  const toggleGroup = useCallback((key) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const formatDate = useCallback(
    (value) =>
      value
        ? new Date(value).toLocaleDateString(i18n.language, {
            year: "numeric",
            month: "short",
            day: "numeric",
          })
        : "",
    [i18n.language],
  );

  const renderGridCard = (item, { isContinue = false } = {}) => {
    const type = item.media_type === "tv" ? "tv" : "movie";
    const key = `${type}_${item.id}`;
    const rating = getRating(item);
    const pk = item._pk || key;
    return (
      <MediaCard
        key={item._pk || key}
        item={item}
        onClick={() => onSelect(item)}
        progress={isContinue ? progress[pk] || 0 : 0}
        watched={watched}
        onMarkWatched={onMarkWatched}
        onMarkUnwatched={onMarkUnwatched}
        ageRating={rating.cert}
        restricted={isRestricted(rating.minAge, ageLimitSetting)}
        imdbRating={gridRatings[key]?.imdb?.value ?? null}
        onRemove={isContinue ? onDismissContinue : undefined}
      />
    );
  };

  const empty = (
    <div className="empty-state">
      <EyeIcon />
      <h3>{t(`library.empty.${tab}.title`)}</h3>
      <p>{t(`library.empty.${tab}.text`)}</p>
    </div>
  );

  return (
    <div className="fade-in library">
      <div className="library-header">
        <div>
          <div className="library-title">{t("library.title")}</div>
          <div className="library-sub">{t("library.subtitle")}</div>
        </div>
        <div className="library-tabs" role="tablist">
          {TABS.map((id) => (
            <button
              key={id}
              role="tab"
              aria-selected={tab === id}
              className={`library-tab${tab === id ? " library-tab--active" : ""}`}
              onClick={() => setTab(id)}
            >
              {t(`library.tabs.${id}`)}
              <span className="library-tab__count">
                {id === "history"
                  ? groups.all.length
                  : id === "continue"
                    ? inProgress.length
                    : saved.length}
              </span>
            </button>
          ))}
        </div>
      </div>

      {tab === "history" && (
        <div className="library-section">
          <div className="history-toolbar">
            <div className="history-filters">
              {HISTORY_FILTERS.map((id) => (
                <button
                  key={id}
                  className={`history-filter${filter === id ? " history-filter--active" : ""}`}
                  onClick={() => setFilter(id)}
                >
                  {t(`library.filters.${id}`)}
                  <span className="history-filter__count">{groups[id].length}</span>
                </button>
              ))}
            </div>
            <input
              className="history-search"
              type="search"
              value={query}
              placeholder={t("library.searchPlaceholder")}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>

          {visibleGroups.length === 0 ? (
            query || filter !== "all" ? (
              <div className="shelf-empty">{t("library.noMatches")}</div>
            ) : (
              empty
            )
          ) : (
            <div className="history-groups">
              {visibleGroups.map((group) => (
                <HistoryGroup
                  key={group.key}
                  group={group}
                  rating={historyRatings[group.key]}
                  expanded={expanded.has(group.key)}
                  onToggle={toggleGroup}
                  watched={watched}
                  progress={progress}
                  onSelect={onSelect}
                  onRemove={onRemoveHistory}
                  onRemoveGroup={onRemoveHistoryGroup}
                  formatDate={formatDate}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {tab === "continue" && (
        <div className="library-section">
          {inProgress.length === 0 ? (
            empty
          ) : (
            <div className="cards-grid">
              {inProgress.map((item) => renderGridCard(item, { isContinue: true }))}
            </div>
          )}
        </div>
      )}

      {tab === "watchlist" && (
        <div className="library-section">
          {saved.length === 0 ? (
            empty
          ) : (
            <>
              {sort !== "manual" && (
                <div className="library-section-title">
                  {t("library.watchlist", { count: saved.length })}
                  <span className="library-section-note">
                    {t(`library.sort.${sort}`)}
                  </span>
                </div>
              )}
              <div className="cards-grid">
                {saved.map((item) => renderGridCard(item))}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

// ── One title in the history list ────────────────────────────────────────────

function HistoryGroup({
  group,
  rating,
  expanded,
  onToggle,
  watched,
  progress,
  onSelect,
  onRemove,
  onRemoveGroup,
  formatDate,
}) {
  const { t } = useTranslation();
  const isSeries = group.media_type === "tv";
  const imdb = Number(rating?.imdb?.value);
  const hasImdb = Number.isFinite(imdb) && imdb > 0;
  const tmdb = Number(group.vote_average);
  const hasTmdb = Number.isFinite(tmdb) && tmdb > 0;

  const openTitle = () =>
    onSelect(
      isSeries
        ? { ...group.entries[0], media_type: "tv" }
        : { ...group.entries[0], media_type: "movie" },
    );

  return (
    <article className={`history-group${expanded ? " history-group--open" : ""}`}>
      <div
        className="history-group__head"
        onClick={isSeries ? () => onToggle(group.key) : openTitle}
      >
        <div className="history-group__poster">
          {group.poster_path ? (
            <img src={imgUrl(group.poster_path, "w185")} alt="" loading="lazy" />
          ) : (
            <span className="history-group__poster-fallback">
              {(group.title || "?").slice(0, 1)}
            </span>
          )}
        </div>

        <div className="history-group__info">
          <div className="history-group__title">{group.title}</div>
          <div className="history-group__meta">
            {hasImdb ? (
              <span className="history-group__rating">
                <ImdbIcon height={13} />
                {imdb.toFixed(1)}
              </span>
            ) : hasTmdb ? (
              <span className="history-group__rating">
                <TmdbIcon height={13} />
                {tmdb.toFixed(1)}
              </span>
            ) : null}
            {group.year && <span>{group.year}</span>}
            <span>{isSeries ? t("common.series") : t("common.movie")}</span>
            {isSeries && (
              <span>
                {t("library.episodesWatched", { count: group.episodeCount })}
              </span>
            )}
            <span>
              {t("library.lastWatched", { date: formatDate(group.lastWatchedAt) })}
            </span>
          </div>

          {isSeries && (
            <div className="history-group__seasons">
              {group.seasons.map((season) => (
                <span className="history-season-chip" key={season.season}>
                  {season.season === 0
                    ? t("library.specials")
                    : t("library.season", { number: season.season })}
                  <span className="history-season-chip__count">
                    {season.episodes.length}
                  </span>
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="history-group__actions">
          {isSeries && (
            <button
              className={`history-group__toggle${expanded ? " history-group__toggle--open" : ""}`}
              aria-label={expanded ? t("library.collapse") : t("library.expand")}
              aria-expanded={expanded}
              onClick={(event) => {
                event.stopPropagation();
                onToggle(group.key);
              }}
            >
              <ChevronRightIcon size={18} />
            </button>
          )}
          <button
            className="history-remove-btn"
            title={t("library.removeFromHistory")}
            aria-label={t("library.removeFromHistory")}
            onClick={(event) => {
              event.stopPropagation();
              onRemoveGroup(group);
            }}
          >
            ✕
          </button>
        </div>
      </div>

      {isSeries && expanded && (
        <div className="history-group__body">
          {group.seasons.map((season) => (
            <div className="history-season" key={season.season}>
              <div className="history-season__title">
                {season.season === 0
                  ? t("library.specials")
                  : t("library.season", { number: season.season })}
                <span className="history-season__progress">
                  {t("library.seasonWatched", {
                    watched: season.episodes.filter(
                      (entry) => watched?.[progressKeyOf(entry)],
                    ).length,
                    total: season.episodes.length,
                  })}
                </span>
                <span className="history-season__bar">
                  <span
                    style={{
                      width: `${Math.round(seasonProgress(season, watched) * 100)}%`,
                    }}
                  />
                </span>
              </div>
              <div className="history-episodes">
                {season.episodes.map((entry) => {
                  const pk = progressKeyOf(entry);
                  const pct = progress?.[pk] || 0;
                  const seen = !!watched?.[pk];
                  return (
                    <div
                      className={`history-episode${seen ? " history-episode--watched" : ""}`}
                      key={pk}
                      onClick={() => onSelect({ ...entry, media_type: "tv" })}
                    >
                      <span className="history-episode__num">
                        E{String(entry.episode ?? 0).padStart(2, "0")}
                      </span>
                      <span className="history-episode__name">
                        {entry.episodeName || t("library.episode", { number: entry.episode })}
                        {seen && <WatchedIcon size={14} />}
                      </span>
                      <span className="history-episode__date">
                        {formatDate(entry.watchedAt)}
                      </span>
                      <span className="history-episode__bar">
                        <span style={{ width: `${Math.min(pct, 100)}%` }} />
                      </span>
                      <button
                        className="history-remove-btn"
                        title={t("library.removeFromHistory")}
                        aria-label={t("library.removeFromHistory")}
                        onClick={(event) => {
                          event.stopPropagation();
                          onRemove(entry);
                        }}
                      >
                        ✕
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </article>
  );
}
