import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import HomeRow from "../components/HomeRow";
import HeroCarousel from "../components/HeroCarousel";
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
  onDismissContinue,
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
  const heroItems = useMemo(
    () => (trending || []).filter((item) => !isUnreleased(item)),
    [trending],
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

      {/* ── Hero slider (always first) ── */}
      {!loading && heroItems.length > 0 && (
        <HeroCarousel items={heroItems} onSelect={onSelect} />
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
              onSelect={onSelect}
              onOpenCategory={onOpenCategory}
              viewMode={viewMode}
            />
          );
        })}
    </div>
  );
}
