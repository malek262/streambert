import { useState, useRef, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { capabilities } from "../platform/capabilities.js";
import { imgUrl } from "../utils/api";
import { useSeasonalEvent } from "../components/seasonalEvents.jsx";
import {
  StreambertLogo,
  HomeIcon,
  SearchIcon,
  HistoryIcon,
  FilmIcon,
  TVIcon,
  SettingsIcon,
  DownloadsQueueIcon,
  QuitIcon,
  BackIcon,
  HelpIcon,
} from "./Icons";
import "../styles/sidebar.css";

// The rail is 72px wide: the watchlist strip can only show a few posters, so
// it reports whether more of the list lies below the fold.
function useStripOverflow(ref, deps) {
  const [overflows, setOverflows] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;

    const update = () => {
      setOverflows(el.scrollHeight - el.scrollTop - el.clientHeight > 4);
    };

    update();
    el.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);

    return () => {
      el.removeEventListener("scroll", update);
      observer.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return overflows;
}

export default function Sidebar({
  activePage,
  page, // legacy callers that do not compute activePage yet
  onNavigate,
  onDiscover,
  onSearch,
  savedList,
  activeDownloads,
  onReorderSaved,
  onRemoveSaved,
  onChangeShortcut,
  canGoBack,
  onBack,
  onShowShortcuts,
}) {
  const { t } = useTranslation();
  // App computes the rail section to highlight (a title page keeps the section
  // it was opened from); `page` only serves callers that predate activePage.
  const railPage = activePage === undefined ? page : activePage;
  const [dragOver, setDragOver] = useState(null);
  const dragItem = useRef(null);
  const dragNode = useRef(null);
  const seasonalEvent = useSeasonalEvent();
  const savedRef = useRef(null);
  const savedOverflows = useStripOverflow(savedRef, [savedList]);

  const [tooltip, setTooltip] = useState(null); // { title, y }
  const [contextMenu, setContextMenu] = useState(null); // { item, x, y }

  useEffect(() => {
    const close = () => setContextMenu(null);
    window.addEventListener("click", close);
    window.addEventListener("contextmenu", close);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("contextmenu", close);
    };
  }, []);

  const handleContextMenu = (e, item) => {
    e.preventDefault();
    e.stopPropagation();
    setTooltip(null);
    setContextMenu({ item, x: e.clientX, y: e.clientY });
  };

  const handleDragStart = (e, index) => {
    dragItem.current = index;
    dragNode.current = e.currentTarget;
    setTimeout(() => {
      if (dragNode.current) dragNode.current.style.opacity = "0.4";
    }, 0);
    e.dataTransfer.effectAllowed = "move";
  };

  const handleDragEnd = () => {
    if (dragNode.current) dragNode.current.style.opacity = "1";
    dragItem.current = null;
    dragNode.current = null;
    setDragOver(null);
  };

  const handleDragEnter = (e, index) => {
    if (dragItem.current === index) return;
    setDragOver(index);
  };

  const handleDrop = (e, dropIndex) => {
    e.preventDefault();
    const fromIndex = dragItem.current;
    if (fromIndex === null || fromIndex === dropIndex) return;

    const newList = [...savedList];
    const [moved] = newList.splice(fromIndex, 1);
    newList.splice(dropIndex, 0, moved);

    const newOrder = newList.map((item) => `${item.media_type}_${item.id}`);
    onReorderSaved(newOrder);
    setDragOver(null);
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
  };

  const handleMouseEnter = (e, title) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setTooltip({ title, y: rect.top + rect.height / 2 });
  };

  const handleMouseLeave = () => {
    setTooltip(null);
  };

  return (
    <div className="sidebar">
      <div
        className="sidebar-brand"
        onClick={() => onNavigate("home")}
        title={t("sidebar.appName")}
        role="button"
        tabIndex={0}
        aria-label={t("sidebar.appName")}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onNavigate("home");
          }
        }}
      >
        <div className="sidebar-logo">
          <StreambertLogo />
          {seasonalEvent && seasonalEvent.render()}
        </div>
        <span className="sidebar-wordmark">{t("sidebar.appName")}</span>
      </div>

      {canGoBack && (
        <SideBtn onClick={onBack} icon={<BackIcon />} label={t("sidebar.back")} />
      )}

      <SideBtn onClick={onSearch} icon={<SearchIcon />} label={t("sidebar.search")} />
      <SideBtn
        active={railPage === "home"}
        onClick={() => onNavigate("home")}
        icon={<HomeIcon />}
        label={t("sidebar.home")}
      />
      <SideBtn
        active={railPage === "discover"}
        onClick={onDiscover}
        icon={<FilmIcon />}
        label={t("sidebar.discover")}
      />
      <SideBtn
        active={railPage === "iptv"}
        onClick={() => onNavigate("iptv")}
        icon={<TVIcon />}
        label={t("iptv.title")}
      />
      <SideBtn
        active={railPage === "history"}
        onClick={() => onNavigate("history")}
        icon={<HistoryIcon />}
        label={t("sidebar.library")}
      />
      {capabilities.downloads && (
      <SideBtn
        active={railPage === "downloads"}
        onClick={() => onNavigate("downloads")}
        icon={<DownloadsQueueIcon />}
        label={t("sidebar.downloads")}
        badge={activeDownloads > 0 ? activeDownloads : null}
      />
      )}

      <div className="sidebar-sep" />

      {savedList.length > 0 && (
        <div className="sidebar-saved-section">
          <div className="sidebar-saved-label">
            <span className="sidebar-saved-name">{t("sidebar.watchlist")}</span>
            <span className="sidebar-saved-count">{savedList.length}</span>
          </div>

          <div className="sidebar-saved" ref={savedRef}>
            <div className="sidebar-saved-list">
              {savedList.map((item, index) => {
                const key = `${item.media_type}_${item.id}`;
                const title = item.title || item.name;
                return (
                  <div
                    key={key}
                    className={`saved-thumb${dragOver === index ? " drag-over" : ""}`}
                    draggable
                    onDragStart={(e) => handleDragStart(e, index)}
                    onDragEnd={handleDragEnd}
                    onDragEnter={(e) => handleDragEnter(e, index)}
                    onDragOver={handleDragOver}
                    onDrop={(e) => handleDrop(e, index)}
                    onContextMenu={(e) => handleContextMenu(e, item)}
                    onMouseEnter={(e) => handleMouseEnter(e, title)}
                    onMouseLeave={handleMouseLeave}
                    style={{ cursor: "grab", position: "relative" }}
                  >
                    <button
                      type="button"
                      className="saved-thumb__open"
                      aria-label={title}
                      onClick={() =>
                        onNavigate(item.media_type === "tv" ? "tv" : "movie", item, {
                          fromWatchlist: true,
                        })
                      }
                    >
                      {item.poster_path ? (
                        <img
                          src={imgUrl(item.poster_path, "w200")}
                          alt=""
                          draggable={false}
                        />
                      ) : (
                        <span className="no-img">
                          {item.media_type === "tv" ? <TVIcon /> : <FilmIcon />}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      className="saved-thumb__remove"
                      title={t("sidebar.unpin")}
                      aria-label={`${t("sidebar.unpin")}: ${title}`}
                      onMouseEnter={handleMouseLeave}
                      onClick={() => {
                        setTooltip(null);
                        onChangeShortcut(item, false);
                      }}
                    >
                      ×
                    </button>
                    {dragOver === index && (
                      <div
                        style={{
                          position: "absolute",
                          top: 0,
                          left: 0,
                          right: 0,
                          height: 3,
                          background: "var(--red)",
                          borderRadius: 2,
                          pointerEvents: "none",
                        }}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div
            className={`sidebar-saved-fade${savedOverflows ? " is-visible" : ""}`}
            aria-hidden="true"
          />
        </div>
      )}

      {tooltip && (
        <div className="saved-thumb-tooltip" style={{ top: tooltip.y }}>
          {tooltip.title}
        </div>
      )}

      {contextMenu && (
        <div
          className="sidebar-context-menu"
          style={{
            position: "fixed",
            top: contextMenu.y,
            left: contextMenu.x,
            zIndex: 9999,
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <div
            className="sidebar-context-menu-item"
            onClick={() => {
              onRemoveSaved && onRemoveSaved(contextMenu.item);
              setContextMenu(null);
            }}
          >
            {t("sidebar.removeSaved")}
          </div>
        </div>
      )}

      <div className="sidebar-bottom">
        <SideBtn
          onClick={onShowShortcuts}
          icon={<HelpIcon />}
          label={t("sidebar.help")}
        />
        <SideBtn
          active={railPage === "settings"}
          onClick={() => onNavigate("settings")}
          icon={<SettingsIcon />}
          label={t("sidebar.settings")}
        />
        <button
          className="sidebar-btn sidebar-btn--quit"
          onClick={() => window.electron?.quitApp?.()}
          title={t("sidebar.quit")}
          aria-label={t("sidebar.quit")}
        >
          <QuitIcon />
          <span className="tooltip">{t("sidebar.quit")}</span>
        </button>
      </div>
    </div>
  );
}

function SideBtn({ active, onClick, icon, label, badge }) {
  return (
    <button
      className={`sidebar-btn ${active ? "active" : ""}`}
      aria-label={label}
      aria-current={active ? "page" : undefined}
      onClick={onClick}
      style={{ position: "relative" }}
    >
      {icon}
      <span className="tooltip">{label}</span>
      {badge && (
        <span
          style={{
            position: "absolute",
            top: 4,
            right: 4,
            minWidth: 16,
            height: 16,
            borderRadius: 8,
            background: "var(--red)",
            color: "white",
            fontSize: 10,
            fontWeight: 700,
            lineHeight: "16px",
            textAlign: "center",
            padding: "0 4px",
          }}
        >
          {badge}
        </span>
      )}
    </button>
  );
}
