import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PlayIcon, SearchIcon, StarIcon, TVIcon } from "../components/Icons";
import LiveTvPlayer from "../components/LiveTvPlayer";
import {
  channelStatus,
  filterChannels,
  genreId,
  isFavorite,
  recordChannelResult,
  toggleFavorite,
} from "../utils/iptvDirectory.mjs";
import { storage } from "../utils/storage";
import "../styles/iptv.css";

const PAGE_SIZE = 36;
const QUICK_PLAYLISTS = ["sports", "news", "documentary", "entertainment", "music"];
const EMPTY_FILTERS = {
  query: "",
  language: "",
  country: "",
  group: "",
  availability: "available",
};
const EMPTY_ROWS = [];
const HEALTH_KEY = "iptvPlaybackHealth";
const FAVORITES_KEY = "iptvFavorites";

function useGuide(selectedSourceId, selectSource, reloadToken) {
  const [directory, setDirectory] = useState(null);
  const [playlist, setPlaylist] = useState(null);
  const directoryGeneration = useRef(0);
  const guideGeneration = useRef(0);

  useEffect(() => {
    const generation = ++directoryGeneration.current;
    let cancelled = false;
    const current = () => !cancelled && generation === directoryGeneration.current;
    const load = async () => {
      try {
        const result = await window.electron?.listIptvSources?.();
        if (!current()) return;
        if (!result?.ok) throw new Error("Guide unavailable");
        setDirectory(result);
        // An explicit selection is never replaced by the API default; a
        // retry after a failure therefore cannot silently change playlists.
        selectSource((old) => old || result.defaultId);
      } catch {
        if (current()) setDirectory({ error: true });
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [reloadToken, selectSource]);

  useEffect(() => {
    if (!selectedSourceId) return;
    const generation = ++guideGeneration.current;
    let cancelled = false;
    const current = () => !cancelled && generation === guideGeneration.current;
    const load = async () => {
      let result;
      try {
        result = await window.electron?.listIptvChannels?.(selectedSourceId);
        if (!result?.ok) throw new Error("Playlist unavailable");
      } catch {
        if (current()) setPlaylist({ sourceId: selectedSourceId, error: true });
        return;
      }
      if (!current()) return;
      const channels = result.channels;
      const needsLanguages = channels.some((channel) => !channel.languages.length);
      setPlaylist({
        sourceId: selectedSourceId,
        channels,
        languagePending: needsLanguages,
      });
      if (!needsLanguages) return;
      try {
        const metadata = await window.electron?.getIptvLanguages?.(selectedSourceId);
        if (!current()) return;
        setPlaylist({
          sourceId: selectedSourceId,
          channels: channels.map((channel) =>
            metadata?.languages?.[channel.key]
              ? { ...channel, languages: metadata.languages[channel.key] }
              : channel,
          ),
        });
      } catch {
        if (current()) setPlaylist({ sourceId: selectedSourceId, channels });
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [selectedSourceId, reloadToken]);

  const invalidate = useCallback(() => {
    guideGeneration.current++;
    setPlaylist(null);
  }, []);
  const clear = useCallback(() => {
    directoryGeneration.current++;
    guideGeneration.current++;
    setDirectory(null);
    setPlaylist(null);
  }, []);

  return {
    directory,
    playlist: playlist?.sourceId === selectedSourceId ? playlist : null,
    invalidate,
    clear,
  };
}

function StationLogo({ channel }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="iptv-channel__logo" aria-hidden="true">
      {channel.logo && !failed ? (
        <img
          src={channel.logo}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      ) : (
        <TVIcon />
      )}
    </span>
  );
}

function StationRow({
  channel,
  status,
  active,
  favorite,
  country,
  language,
  onPlay,
  onToggleFavorite,
}) {
  const { t } = useTranslation();
  return (
    <li className="iptv-channel-row">
      <button
        className="iptv-channel"
        type="button"
        aria-current={active || undefined}
        onClick={() => onPlay(channel)}
      >
        <StationLogo channel={channel} />
        <span className="iptv-channel__details">
          <strong>{channel.name}</strong>
          <span>
            {[country, ...channel.languages.map(language)]
              .filter(Boolean)
              .slice(0, 3)
              .join(" · ") || t("iptv.languageUnknown")}
          </span>
        </span>
        <span className="iptv-channel__meta">
          {!!channel.quality && (
            <span className="iptv-channel__quality">{channel.quality}</span>
          )}
          <span className={`iptv-channel__status is-${status}`}>
            {channel.geoBlocked && status === "untested"
              ? t("iptv.geoBlocked")
              : channel.limitedHours && status === "untested"
                ? t("iptv.limitedHours")
                : t(`iptv.status.${status}`)}
          </span>
        </span>
        <span className="iptv-channel__play" aria-hidden="true">
          <PlayIcon />
        </span>
      </button>
      <button
        className="iptv-channel__fav"
        type="button"
        aria-pressed={favorite}
        aria-label={
          favorite ? t("iptv.removeFavorite") : t("iptv.addFavorite")
        }
        title={favorite ? t("iptv.removeFavorite") : t("iptv.addFavorite")}
        onClick={() => onToggleFavorite(channel)}
      >
        <StarIcon />
      </button>
    </li>
  );
}

function Filter({ label, value, options, onChange, disabled }) {
  return (
    <label className="iptv-field">
      <span>{label}</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
      >
        {options.map(([id, name]) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}

export default function IPTVPage() {
  const { t, i18n } = useTranslation();
  const [sourceId, setSourceId] = useState("");
  const [retry, setRetry] = useState(0);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [attempt, setAttempt] = useState(null);
  const [now, setNow] = useState(Date.now);
  const [view, setView] = useState("guide");
  const [health, setHealth] = useState(() => storage.get(HEALTH_KEY) || {});
  const [favorites, setFavorites] = useState(
    () => storage.get(FAVORITES_KEY) || [],
  );
  const { directory, playlist, invalidate, clear } = useGuide(
    sourceId,
    setSourceId,
    retry,
  );
  // The favourites list is its own guide: same rows, same filters, but it
  // spans every playlist instead of the one that is selected.
  const favoritesView = view === "favorites";
  const rows = favoritesView ? favorites : playlist?.channels || EMPTY_ROWS;

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    storage.set(HEALTH_KEY, health);
  }, [health]);
  useEffect(() => {
    storage.set(FAVORITES_KEY, favorites);
  }, [favorites]);

  const languages = useMemo(
    () => new Intl.DisplayNames([i18n.language], { type: "language" }),
    [i18n.language],
  );
  const regions = useMemo(
    () => new Intl.DisplayNames([i18n.language], { type: "region" }),
    [i18n.language],
  );
  const languageName = useCallback(
    (code) => {
      try {
        return languages.of(code) || code;
      } catch {
        return code;
      }
    },
    [languages],
  );
  const regionName = useCallback(
    (code) => {
      if (!code) return "";
      try {
        return regions.of(code.toUpperCase()) || code;
      } catch {
        return code;
      }
    },
    [regions],
  );
  // Known genre ids have translations; anything else falls back to the label.
  const categoryName = useCallback(
    (value, fallback = value) => {
      const id = genreId(value);
      return id ? t(`iptv.genre.${id}`, { defaultValue: fallback }) : fallback;
    },
    [t],
  );
  const sourceName = useCallback(
    (source) =>
      source.kind === "category"
        ? categoryName(genreId(source.id) ? source.id : source.name, source.name)
        : source.name,
    [categoryName],
  );

  const languageChoices = [
    ...new Set(rows.flatMap((row) => row.languages).concat(filters.language)),
  ]
    .filter((code) => code && code !== "unknown")
    .map((code) => [code, languageName(code)])
    .sort((a, b) => a[1].localeCompare(b[1]));
  const countryChoices = [...new Set(rows.map((row) => row.country).filter(Boolean))]
    .map((code) => [code, regionName(code)])
    .sort((a, b) => a[1].localeCompare(b[1]));
  const groups = [...new Set(rows.flatMap((row) => row.groups))].sort();
  const matches = useMemo(
    () => filterChannels(rows, { ...filters, now }, health),
    [rows, filters, now, health],
  );
  const sources = directory?.sources || EMPTY_ROWS;
  const activeSource = sources.find((source) => source.id === sourceId);
  // The favourites list never waits for a playlist: it is already complete.
  const loading =
    !favoritesView && (!directory || (!!directory.sources && !playlist));
  const unavailable =
    !favoritesView && (directory?.error || playlist?.error);
  const showCategory = favoritesView || activeSource?.kind === "country";
  const showCountry = favoritesView || activeSource?.kind !== "country";
  const hasFilters = Object.keys(EMPTY_FILTERS).some(
    (key) => filters[key] !== EMPTY_FILTERS[key],
  );

  const changeSource = (id) => {
    if (!id || id === sourceId) return;
    invalidate();
    setSourceId(id);
    setView("guide");
    setFilters((previous) => ({ ...previous, country: "", group: "" }));
    setLimit(PAGE_SIZE);
  };
  const changeFilter = (key, value) => {
    setFilters((previous) => ({ ...previous, [key]: value }));
    setLimit(PAGE_SIZE);
  };
  const resetFilters = () => {
    setFilters(EMPTY_FILTERS);
    setLimit(PAGE_SIZE);
  };
  const play = (channel) =>
    setAttempt((previous) => ({ id: (previous?.id || 0) + 1, channel }));
  const onToggleFavorite = useCallback(
    (channel) =>
      setFavorites((previous) => toggleFavorite(previous, channel, sourceId)),
    [sourceId],
  );
  const onResult = useCallback((key, status) => {
    const at = Date.now();
    setNow(at);
    setHealth((previous) => recordChannelResult(previous, key, status, at));
  }, []);

  return (
    <div className="iptv-page">
      <header className="iptv-page__header">
        <div>
          <h1>{t("iptv.title")}</h1>
          <p>{t("iptv.intro")}</p>
        </div>
        <div className="iptv-playlist">
          <label className="iptv-field">
            <span>{t("iptv.playlist")}</span>
            <select
              value={sourceId}
              onChange={(event) => changeSource(event.target.value)}
              disabled={!sources.length}
            >
              {!sources.length && <option value="">—</option>}
              {[
                ["category", t("iptv.categories")],
                ["country", t("iptv.countries")],
              ].map(([kind, name]) => (
                <optgroup key={kind} label={name}>
                  {sources
                    .filter((source) => source.kind === kind)
                    .map((source) => (
                      <option value={source.id} key={source.id}>
                        {sourceName(source)}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
          </label>
        </div>
        <div className="iptv-presets" aria-label={t("iptv.categories")}>
          <button
            type="button"
            className="iptv-presets__fav"
            aria-pressed={favoritesView}
            onClick={() => setView(favoritesView ? "guide" : "favorites")}
          >
            <StarIcon />
            {t("iptv.favorites")}
            <span className="iptv-presets__count">{favorites.length}</span>
          </button>
          {QUICK_PLAYLISTS.map((id) => sources.find((source) => source.id === id))
            .filter(Boolean)
            .map((source) => (
              <button
                key={source.id}
                type="button"
                aria-pressed={!favoritesView && sourceId === source.id}
                onClick={() => changeSource(source.id)}
              >
                {sourceName(source)}
              </button>
            ))}
        </div>
      </header>
      <div className="iptv-desk">
        <LiveTvPlayer
          attempt={attempt}
          onResult={onResult}
          onRetry={() => attempt && play(attempt.channel)}
          onStop={() => setAttempt(null)}
        />
        <section className="iptv-guide" aria-labelledby="iptv-guide-heading">
          <div className="iptv-guide__heading">
            <h2 id="iptv-guide-heading">
              {favoritesView
                ? t("iptv.favorites")
                : activeSource
                  ? sourceName(activeSource)
                  : t("iptv.guide")}
            </h2>
            {!loading && !unavailable && (
              <span aria-live="polite">
                {t("iptv.channelCount", { count: matches.length })}
              </span>
            )}
          </div>
          <label className="iptv-search">
            <SearchIcon />
            <input
              type="search"
              aria-label={t("iptv.search")}
              placeholder={t("iptv.search")}
              value={filters.query}
              onChange={(event) => changeFilter("query", event.target.value)}
            />
          </label>
          <div className="iptv-filters">
            <Filter
              label={t("iptv.language")}
              value={filters.language}
              onChange={(value) => changeFilter("language", value)}
              options={[
                ["", t("iptv.allLanguages")],
                ...languageChoices,
                ["unknown", t("iptv.languageUnknown")],
              ]}
            />
            {showCategory && (
              <Filter
                label={t("iptv.category")}
                value={filters.group}
                onChange={(value) => changeFilter("group", value)}
                options={[
                  ["", t("iptv.allCategories")],
                  ...groups.map((group) => [group, categoryName(group)]),
                ]}
              />
            )}
            {showCountry && (
              <Filter
                label={t("iptv.country")}
                value={filters.country}
                onChange={(value) => changeFilter("country", value)}
                options={[["", t("iptv.allCountries")], ...countryChoices]}
              />
            )}
            <Filter
              label={t("iptv.availability")}
              value={filters.availability}
              onChange={(value) => changeFilter("availability", value)}
              options={["available", "played", "all"].map((id) => [
                id,
                t(`iptv.availabilityMode.${id}`),
              ])}
            />
          </div>
          <div className="iptv-guide__note">
            <span>
              {favoritesView
                ? t("iptv.favoritesHint")
                : playlist?.languagePending
                  ? t("iptv.loadingLanguages")
                  : t("iptv.guideHint")}
            </span>
            {hasFilters && (
              <button type="button" onClick={resetFilters}>
                {t("iptv.clearFilters")}
              </button>
            )}
          </div>
          {unavailable ? (
            <div className="iptv-guide__message" role="alert">
              <strong>{t("iptv.guideFailed")}</strong>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  clear();
                  setRetry((value) => value + 1);
                }}
              >
                {t("iptv.retry")}
              </button>
            </div>
          ) : loading ? (
            <div className="iptv-guide__message" role="status">
              <span className="spinner" aria-hidden="true" />
              {t("iptv.loadingGuide")}
            </div>
          ) : !matches.length ? (
            <div className="iptv-guide__message" role="status">
              <strong>
                {t(favoritesView ? "iptv.noFavorites" : "iptv.noResults")}
              </strong>
              <span>
                {t(
                  favoritesView
                    ? "iptv.noFavoritesHint"
                    : filters.availability === "played"
                      ? "iptv.playedHint"
                      : "iptv.noResultsHint",
                )}
              </span>
            </div>
          ) : (
            <div className="iptv-guide__scroll" key={`${view}:${sourceId}`}>
              <ul className="iptv-channels" aria-label={t("iptv.guide")}>
                {matches.slice(0, limit).map((channel) => (
                  <StationRow
                    key={channel.key}
                    channel={channel}
                    active={channel.key === attempt?.channel.key}
                    favorite={isFavorite(favorites, channel.key)}
                    status={channelStatus(health[channel.key], now)}
                    country={regionName(channel.country)}
                    language={languageName}
                    onPlay={play}
                    onToggleFavorite={onToggleFavorite}
                  />
                ))}
              </ul>
              {matches.length > limit && (
                <button
                  className="btn btn-ghost iptv-guide__more"
                  type="button"
                  onClick={() => setLimit((value) => value + PAGE_SIZE)}
                >
                  {t("iptv.showMore")}
                </button>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
