// ── Subtitle panel (player) ──────────────────────────────────────────────────
// Opened from the player's subtitle button: switches the provider's captions
// off, searches the app's subtitle providers for the episode that is playing,
// and loads one into the app's own overlay.

import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { SUBTITLE_LANGUAGES, LANG_LABEL } from "../utils/subtitles";
import { subtitleBadges } from "../utils/subtitleRank.mjs";

const BADGE_LABEL = {
  hi: "HI",
  ai: "AI",
  machine: "MT",
  timing: "!",
  quality: "?",
};

function formatOffset(ms) {
  const value = Number(ms) || 0;
  if (!value) return "0.0s";
  return `${value > 0 ? "+" : "−"}${(Math.abs(value) / 1000).toFixed(1)}s`;
}

export default function PlayerSubtitleMenu({
  position,
  onClose,
  subs,
  pipOpen = false,
  onOpenSettings,
  toggleRef,
}) {
  const { t } = useTranslation();
  const menuRef = useRef(null);
  const {
    language,
    setLanguage,
    excludeMachine,
    setExcludeMachine,
    results,
    searching,
    error,
    loadingId,
    active,
    serverSubsOff,
    setServerCaptions,
    serverTracks,
    serverTrack,
    refreshServerTracks,
    selectServerTrack,
    keysLoaded,
    hasKeys,
    search,
    load,
    clear,
    shiftOffset,
    resetOffset,
  } = subs;

  // The provider's own tracks exist only once its player has built them, so
  // they are read when the panel opens.
  useEffect(() => {
    refreshServerTracks?.();
  }, [refreshServerTracks]);

  // Close on a click outside, but not on the button that opened it: that
  // button toggles the panel itself.
  useEffect(() => {
    const onPointerDown = (event) => {
      if (menuRef.current?.contains(event.target)) return;
      if (toggleRef?.current?.contains(event.target)) return;
      onClose();
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [onClose, toggleRef]);

  return (
    <div
      ref={menuRef}
      className="player-submenu"
      style={{ top: position.top, left: position.left }}
      onClick={(event) => event.stopPropagation()}
    >
      <div className="player-submenu__head">
        <span className="player-submenu__title">
          {t("playerSubtitles.title")}
        </span>
        <button
          type="button"
          className="player-submenu__close"
          onClick={onClose}
          aria-label={t("common.close")}
        >
          ×
        </button>
      </div>

      <button
        type="button"
        className={`player-submenu__toggle${serverSubsOff ? " player-submenu__toggle--on" : ""}`}
        onClick={() => setServerCaptions(!serverSubsOff)}
      >
        <span>{t("playerSubtitles.serverSubs")}</span>
        <span className="player-submenu__state">
          {serverSubsOff ? t("playerSubtitles.off") : t("playerSubtitles.on")}
        </span>
      </button>

      {serverTracks.length > 0 && (
        <div className="player-submenu__tracks">
          <div className="player-submenu__note">
            {t("playerSubtitles.serverTracks")}
          </div>
          {serverTracks.map((track) => (
            <button
              key={track.id}
              type="button"
              className={`player-submenu__item${serverTrack === track.key ? " player-submenu__item--active" : ""}`}
              onClick={() =>
                selectServerTrack(serverTrack === track.key ? null : track.key)
              }
              title={track.label}
            >
              <span className="player-submenu__item-name">{track.label}</span>
              <span className="player-submenu__item-meta">
                <span>{track.language || t("playerSubtitles.serverTrack")}</span>
              </span>
            </button>
          ))}
        </div>
      )}

      <div className="player-submenu__row">
        <select
          className="player-submenu__select"
          value={language}
          onChange={(event) => setLanguage(event.target.value)}
          aria-label={t("playerSubtitles.language")}
        >
          {SUBTITLE_LANGUAGES.map((entry) => (
            <option key={entry.code} value={entry.code}>
              {entry.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="player-submenu__btn"
          onClick={() => search(language)}
          disabled={searching || !keysLoaded || !hasKeys}
        >
          {searching
            ? t("playerSubtitles.searching")
            : t("playerSubtitles.search")}
        </button>
      </div>

      <label className="player-submenu__check">
        <input
          type="checkbox"
          checked={excludeMachine}
          onChange={(event) => setExcludeMachine(event.target.checked)}
        />
        <span>{t("playerSubtitles.hideMachine")}</span>
      </label>

      {pipOpen && (
        <div className="player-submenu__note">
          {t("playerSubtitles.pipNote")}
        </div>
      )}

      {keysLoaded && !hasKeys && (
        <div className="player-submenu__note">
          {t("playerSubtitles.noKey")}
          {onOpenSettings && (
            <button
              type="button"
              className="player-submenu__link"
              onClick={onOpenSettings}
            >
              {t("playerSubtitles.openSettings")}
            </button>
          )}
        </div>
      )}

      {error && <div className="player-submenu__error">{error}</div>}

      {active && (
        <div className="player-submenu__active">
          <div className="player-submenu__active-name" title={active.label}>
            {active.label}
          </div>
          <div className="player-submenu__offset">
            <button type="button" onClick={() => shiftOffset(-500)}>
              −0.5s
            </button>
            <span title={t("playerSubtitles.offset")}>
              {formatOffset(active.offsetMs)}
            </span>
            <button type="button" onClick={() => shiftOffset(500)}>
              +0.5s
            </button>
            <button
              type="button"
              onClick={resetOffset}
              disabled={active.offsetMs === 0}
            >
              {t("playerSubtitles.reset")}
            </button>
            <button
              type="button"
              className="player-submenu__remove"
              onClick={clear}
            >
              {t("playerSubtitles.remove")}
            </button>
          </div>
        </div>
      )}

      <div className="player-submenu__results">
        {results === null && !searching && (
          <div className="player-submenu__hint">
            {t("playerSubtitles.hint")}
          </div>
        )}
        {results?.length === 0 && !searching && (
          <div className="player-submenu__hint">{t("playerSubtitles.none")}</div>
        )}
        {results?.map((result) => (
          <button
            key={result.file_id}
            type="button"
            className={`player-submenu__item${active?.id === result.file_id ? " player-submenu__item--active" : ""}`}
            onClick={() => load(result)}
            disabled={loadingId === result.file_id}
            title={result.release || result.file_name}
          >
            <span className="player-submenu__item-name">
              {result.release || result.file_name}
            </span>
            <span className="player-submenu__item-meta">
              <span>{LANG_LABEL[result.language] || result.language}</span>
              {result.download_count > 0 && (
                <span>{`${result.download_count.toLocaleString()} ↓`}</span>
              )}
              <span>{result.via_subdl ? "SubDL" : "Wyzie"}</span>
              {result.release_match === "exact" && (
                <span className="player-submenu__badge player-submenu__badge--match">
                  {t("playerSubtitles.sameRelease")}
                </span>
              )}
              {result.release_match === "conflict" && (
                <span className="player-submenu__badge player-submenu__badge--release">
                  {t("playerSubtitles.otherRelease")}
                </span>
              )}
              {subtitleBadges(result).map((badge) => (
                <span
                  key={badge}
                  className={`player-submenu__badge player-submenu__badge--${badge}`}
                >
                  {BADGE_LABEL[badge] || badge}
                </span>
              ))}
              {loadingId === result.file_id && (
                <span>{t("playerSubtitles.loading")}</span>
              )}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
