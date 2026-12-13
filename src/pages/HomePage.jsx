import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import HomeRow from "../components/HomeRow";
import HeroCarousel from "../components/HeroCarousel";
import { isUnreleased } from "../utils/mdblist";
import { shouldHideFromRows } from "../utils/watchedFilter.mjs";
import { loadHomeLayout, loadHomeViewMode } from "../utils/homeLayout";
import useShelfCapacity from "../utils/useShelfCapacity";

const HERO_POOL = 20;
const HERO_SLIDES = 8;

/**
 * Hero candidates: trending movies *and* series, minus unreleased titles and
 * minus anything the user already watched. The hero used to be a fixed slice
 * of the first 8 trending movies, so it showed the same titles on every launch
 * and duplicated the "Trending Movies" row right below it.
 */
function buildHeroItems({ trending, trendingTV, rowFilterSets, hideWatchedMode }) {
  const pool = [];
  const seen = new Set();
  const push = (item, mediaType) => {
    if (!item?.backdrop_path) return;
    if (isUnreleased(item)) return;
    const key = `${mediaType}_${item.id}`;
    if (seen.has(key)) return;
    if (shouldHideFromRows({ ...item, media_type: mediaType }, rowFilterSets, hideWatchedMode)) {
      return;
    }
    seen.add(key);
    pool.push({ ...item, media_type: mediaType });
  };

  const movies = trending || [];
  const shows = trendingTV || [];
  const max = Math.max(movies.length, shows.length);
  // Interleave so the hero is not movies-only.
  for (let index = 0; index < max && pool.length < HERO_POOL; index += 1) {
    push(movies[index], "movie");
    push(shows[index], "tv");
  }

  if (pool.length <= HERO_SLIDES) return pool;

  // Rotate inside the pool instead of always showing the same head: the offset
  // is stable for a day, so the hero changes between launches but not between
  // renders.
  const dayIndex = Math.floor(Date.now() / (24 * 60 * 60 * 1000));
  const offset = (dayIndex * 3) % pool.length;
  const rotated = [...pool.slice(offset), ...pool.slice(0, offset)];
  return rotated.slice(0, HERO_SLIDES);
}

export default function HomePage({
  trending,
  trendingTV,
  loading,
  onSelect,
  progress,
  inProgress,
  offline,
  onRetry,
  homeError,
  watched,
  onMarkWatched,
  onMarkUnwatched,
  onDismissContinue,
  onOpenContinue,
  onHideTitle,
  onToggleSave,
  isSaved,
  history,
  apiKey,
  onOpenCategory,
  rowFilterSets,
  hideWatchedMode,
}) {
  const { t } = useTranslation();
  const capacity = useShelfCapacity();

  // Layout config (order, visibility, row definitions)
  const [layout, setLayout] = useState(() => loadHomeLayout());
  const { order, visible, rowById } = layout;
  const [viewMode, setViewMode] = useState(() => loadHomeViewMode());

  useEffect(() => {
    const refreshLayout = () => {
      setLayout(loadHomeLayout());
      setViewMode(loadHomeViewMode());
    };
    window.addEventListener("streambert:home-layout-changed", refreshLayout);
    return () =>
      window.removeEventListener("streambert:home-layout-changed", refreshLayout);
  }, []);

  const heroItems = useMemo(
    () =>
      buildHeroItems({ trending, trendingTV, rowFilterSets, hideWatchedMode }),
    [trending, trendingTV, rowFilterSets, hideWatchedMode],
  );

  const needed = capacity.count + 2;

  return (
    <div className="fade-in">
      {/* ── Offline ── */}
      {offline && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            minHeight: "60vh",
            gap: 16,
            color: "var(--text2)",
          }}
        >
          <div style={{ fontSize: 48 }}>📡</div>
          <div style={{ fontSize: 20, fontWeight: 600, color: "var(--text)" }}>
            {t("home.offline.title")}
          </div>
          <div style={{ fontSize: 14, color: "var(--text3)" }}>
            {t("home.offline.text")}
          </div>
          <button
            className="btn btn-primary"
            style={{ marginTop: 8 }}
            onClick={onRetry}
          >
            {t("home.offline.retry")}
          </button>
        </div>
      )}

      {!offline && loading && (
        <div className="loader">
          <div className="spinner" />
        </div>
      )}

      {/* ── Trending failed: say so instead of rendering a blank page ── */}
      {!offline && !loading && homeError && (
        <div className="home-error">
          <div className="home-error__text">
            <strong>{t("home.error.title")}</strong>
            <span>
              {homeError.stale ? t("home.error.stale") : t("home.error.text")}
            </span>
          </div>
          <button className="btn btn-secondary" onClick={onRetry}>
            {t("home.offline.retry")}
          </button>
        </div>
      )}

      {/* ── Hero slider (always first) ── */}
      {!loading && heroItems.length > 0 && (
        <HeroCarousel items={heroItems} onSelect={onSelect} onToggleSave={onToggleSave} isSaved={isSaved} />
      )}

      {/* ── Rows in user-configured order ── */}
      {!offline &&
        order.map((id) => {
          if (!visible[id]) return null;
          const row = rowById[id];
          if (!row) return null;
          if (row.id === "continue" && inProgress.length === 0) return null;
          return (
            <HomeRow
              key={id}
              row={row}
              needed={needed}
              apiKey={apiKey}
              offline={offline}
              history={history}
              inProgress={inProgress}
              progress={progress}
              watched={watched}
              onMarkWatched={onMarkWatched}
              onMarkUnwatched={onMarkUnwatched}
              onDismissContinue={onDismissContinue}
              onOpenContinue={onOpenContinue}
              onHideTitle={onHideTitle}
              onToggleSave={onToggleSave}
              isSaved={isSaved}
              onSelect={onSelect}
              onOpenCategory={onOpenCategory}
              viewMode={viewMode}
              rowFilterSets={rowFilterSets}
              hideWatchedMode={hideWatchedMode}
            />
          );
        })}
    </div>
  );
}
