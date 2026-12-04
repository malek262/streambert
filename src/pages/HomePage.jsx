import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import HomeRow from "../components/HomeRow";
import { PlayIcon, StarIcon } from "../components/Icons";
import { imgUrl } from "../utils/api";
import { isUnreleased } from "../utils/mdblist";
import { loadHomeLayout, loadHomeViewMode } from "../utils/homeLayout";
import useShelfCapacity from "../utils/useShelfCapacity";

export default function HomePage({
  trending,
  loading,
  onSelect,
  progress,
  inProgress,
  offline,
  onRetry,
  watched,
  onMarkWatched,
  onMarkUnwatched,
  history,
  apiKey,
  onOpenCategory,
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

  // The hero must never advertise an unreleased title.
  const hero = useMemo(() => {
    const released = (trending || []).filter((item) => !isUnreleased(item));
    return released[0] || trending?.[0] || null;
  }, [trending]);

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

      {/* ── Hero (always first) ── */}
      {!loading && hero && (
        <div className="hero">
          <div
            className="hero-bg"
            style={{
              backgroundImage: `url(${imgUrl(hero.backdrop_path, "original")})`,
            }}
          />
          <div className="hero-gradient" />
          <div className="hero-content">
            <div className="hero-type">{t("home.heroType")}</div>
            <div className="hero-title">{hero.title || hero.name}</div>
            <div className="hero-meta">
              <span className="hero-rating">
                <StarIcon /> {hero.vote_average?.toFixed(1)}
              </span>
              <span>{hero.release_date?.slice(0, 4)}</span>
            </div>
            <div className="hero-overview">{hero.overview}</div>
            <div className="hero-actions">
              <button
                className="btn btn-primary"
                onClick={() => onSelect({ ...hero, media_type: "movie" })}
              >
                <PlayIcon /> {t("home.watchNow")}
              </button>
              <button
                className="btn btn-secondary"
                onClick={() => onSelect({ ...hero, media_type: "movie" })}
              >
                {t("home.moreInfo")}
              </button>
            </div>
          </div>
        </div>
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
              onSelect={onSelect}
              onOpenCategory={onOpenCategory}
              viewMode={viewMode}
            />
          );
        })}
    </div>
  );
}
