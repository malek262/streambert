import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { tmdbFetch } from "../utils/api";
import {
  getDiscoverPresets,
  getDiscoverSorts,
  LANGUAGE_OPTIONS,
  MOVIE_GENRES,
  NETWORK_OPTIONS,
  ORIGIN_COUNTRIES,
  TV_GENRES,
  WATCH_REGIONS,
  normalizeDiscoverFilters,
} from "../utils/discovery.mjs";

const providerCache = new Map();

function isMeaningfulFilter(key, value) {
  if (key === "sortBy") return value !== "popularity.desc";
  if (key === "watchRegion") return value !== "US";
  if (key === "genreMatch") return value !== "any";
  if (key === "includeAdult") return value === true;
  return value !== "" && value !== null && value !== undefined;
}

function getActiveFilterCount(value) {
  return Object.entries(value).filter(([key, item]) =>
    isMeaningfulFilter(key, item),
  ).length;
}

function splitIds(value) {
  return String(value || "")
    .split(/[,|]/)
    .filter(Boolean);
}

function FilterLabel({ children }) {
  return <span className="tmdb-filter-label">{children}</span>;
}

function ProviderPicker({ apiKey, mediaType, region, value, onChange, open }) {
  const { t } = useTranslation();
  const [providers, setProviders] = useState([]);
  const [query, setQuery] = useState("");
  const selected = splitIds(value);

  useEffect(() => {
    if (!open || !apiKey) return undefined;
    const cacheKey = `${mediaType}:${region}`;
    if (providerCache.has(cacheKey)) {
      setProviders(providerCache.get(cacheKey));
      return undefined;
    }
    const controller = new AbortController();
    tmdbFetch(
      `/watch/providers/${mediaType}?watch_region=${region}`,
      apiKey,
      { signal: controller.signal },
    )
      .then((data) => {
        const results = Array.isArray(data?.results) ? data.results : [];
        providerCache.set(cacheKey, results);
        setProviders(results);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [apiKey, mediaType, open, region]);

  const filtered = providers
    .filter((provider) =>
      provider.provider_name.toLowerCase().includes(query.toLowerCase()),
    )
    .slice(0, 80);

  const toggle = (id) => {
    const stringId = String(id);
    const next = selected.includes(stringId)
      ? selected.filter((item) => item !== stringId)
      : [...selected, stringId];
    onChange(next.join("|"));
  };

  return (
    <div className="tmdb-provider-picker">
      <div className="tmdb-provider-selected">
        {selected.length > 0 ? (
          selected.map((id) => {
            const provider = providers.find(
              (item) => String(item.provider_id) === id,
            );
            return (
              <button
                type="button"
                className="tmdb-selected-chip"
                key={id}
                onClick={() => toggle(id)}
              >
                {provider?.provider_name || `${t("discover.provider")} ${id}`} ×
              </button>
            );
          })
        ) : (
          <span className="tmdb-empty-selection">
            {t("discover.allProviders")}
          </span>
        )}
      </div>
      {open && (
        <div className="tmdb-provider-popover">
          <input
            className="tmdb-inline-input"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("discover.searchProviders")}
          />
          <div className="tmdb-provider-options">
            {filtered.map((provider) => {
              const id = String(provider.provider_id);
              return (
                <button
                  type="button"
                  key={id}
                  className={`tmdb-provider-option${selected.includes(id) ? " active" : ""}`}
                  onClick={() => toggle(id)}
                >
                  <span className="tmdb-provider-check">
                    {selected.includes(id) ? "✓" : ""}
                  </span>
                  {provider.provider_name}
                </button>
              );
            })}
            {filtered.length === 0 && (
              <span className="tmdb-empty-selection">
                {t("discover.noProviders")}
              </span>
            )}
          </div>
          {selected.length > 0 && (
            <button
              type="button"
              className="tmdb-picker-clear"
              onClick={() => onChange("")}
            >
              {t("discover.clearProviders")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export default function TmdbFilters({
  mediaType,
  value,
  onChange,
  onApply,
  onClear,
  onReset,
  presetBaseFilters = {},
  apiKey,
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(() => getActiveFilterCount(value) > 0);
  const [providerOpen, setProviderOpen] = useState(false);
  const [genreMode, setGenreMode] = useState("include");
  const [genres, setGenres] = useState(
    mediaType === "tv" ? TV_GENRES : MOVIE_GENRES,
  );
  const sorts = useMemo(() => getDiscoverSorts(mediaType), [mediaType]);
  const presets = useMemo(
    () => getDiscoverPresets(mediaType, value.watchRegion),
    [mediaType, value.watchRegion],
  );
  const activeCount = getActiveFilterCount(value);
  const availabilityLabels = {
    "": "discover.anyAvailability",
    flatrate: "discover.flatRate",
    free: "discover.free",
    ads: "discover.withAds",
    rent: "discover.rent",
    buy: "discover.buy",
  };

  useEffect(() => {
    setGenres(mediaType === "tv" ? TV_GENRES : MOVIE_GENRES);
    if (!apiKey || !open) return undefined;
    const controller = new AbortController();
    tmdbFetch(`/genre/${mediaType}/list`, apiKey, { signal: controller.signal })
      .then((data) => {
        if (Array.isArray(data?.genres) && data.genres.length > 0) {
          setGenres(data.genres);
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [apiKey, mediaType, open]);

  const update = (key, next) => onChange({ ...value, [key]: next });

  const toggleGenre = (id) => {
    const key = genreMode === "exclude" ? "withoutGenres" : "withGenres";
    const selected = splitIds(value[key]);
    const stringId = String(id);
    const next = selected.includes(stringId)
      ? selected.filter((item) => item !== stringId)
      : [...selected, stringId];
    update(key, next.join(value.genreMatch === "any" ? "|" : ","));
  };

  const applyPreset = (preset) => {
    const next = normalizeDiscoverFilters({
      ...presetBaseFilters,
      ...preset.filters,
      watchRegion: preset.filters.watchRegion || value.watchRegion,
    });
    onChange(next);
    onApply(next);
    setOpen(false);
  };

  const applyAndClose = (next = value) => {
    onApply(next);
    setOpen(false);
  };

  return (
    <div className="tmdb-filter-shell">
      <div className="tmdb-filter-toolbar">
        <label className="tmdb-sort-control">
          <FilterLabel>{t("discover.sort")}</FilterLabel>
          <select
            value={value.sortBy}
            onChange={(event) => update("sortBy", event.target.value)}
          >
            {sorts.map((sort) => (
              <option key={sort} value={sort}>
                {t(`discover.sorts.${sort}`, sort)}
              </option>
            ))}
          </select>
        </label>
        <div className="tmdb-preset-strip" aria-label={t("discover.presets.title")}>
          <span className="tmdb-preset-caption">{t("discover.presets.title")}</span>
          {presets.map((preset) => (
            <button
              type="button"
              className="tmdb-preset-button"
              key={preset.id}
              onClick={() => applyPreset(preset)}
            >
              {t(preset.labelKey)}
            </button>
          ))}
        </div>
        <button
          type="button"
          className={`tmdb-filter-toggle${open ? " active" : ""}`}
          aria-expanded={open}
          onClick={() => setOpen((current) => !current)}
        >
          {t("discover.filters")}
          {activeCount > 0 && <span>{activeCount}</span>}
        </button>
        <button type="button" className="tmdb-reset-button" onClick={onClear}>
          {t("discover.clear")}
        </button>
      </div>

      {activeCount > 0 && (
        <div className="tmdb-filter-summary">
          {value.originCountry && (
            <span>{t("discover.productionCountry")}: {value.originCountry}</span>
          )}
          {value.originalLanguage && (
            <span>{t("discover.language")}: {value.originalLanguage}</span>
          )}
          {value.withGenres && (
            <span>{t("discover.genres")}: {splitIds(value.withGenres).length}</span>
          )}
          {value.watchProviders && (
            <span>{t("discover.providers")}: {splitIds(value.watchProviders).length}</span>
          )}
          {value.voteAverageGte !== "" && (
            <span>{t("discover.minRating")}: {value.voteAverageGte}</span>
          )}
        </div>
      )}

      {open && (
        <div className="tmdb-filter-panel">
          <div className="tmdb-filter-group tmdb-filter-group--wide">
            <div className="tmdb-group-heading">
              <FilterLabel>{t("discover.genres")}</FilterLabel>
              <div className="tmdb-segmented">
                <button
                  type="button"
                  className={genreMode === "include" ? "active" : ""}
                  onClick={() => setGenreMode("include")}
                >
                  {t("discover.include")}
                </button>
                <button
                  type="button"
                  className={genreMode === "exclude" ? "active exclude" : ""}
                  onClick={() => setGenreMode("exclude")}
                >
                  {t("discover.exclude")}
                </button>
              </div>
            </div>
            <div className="tmdb-chip-list tmdb-chip-list--compact">
              {genres.map((genre) => {
                const key = genreMode === "exclude" ? "withoutGenres" : "withGenres";
                const selected = splitIds(value[key]).includes(String(genre.id));
                return (
                  <button
                    type="button"
                    aria-pressed={selected}
                    key={genre.id}
                    className={`tmdb-chip${selected ? " active" : ""}${genreMode === "exclude" ? " tmdb-chip--exclude" : ""}`}
                    onClick={() => toggleGenre(genre.id)}
                  >
                    {genre.name}
                  </button>
                );
              })}
            </div>
            <div className="tmdb-genre-match">
              <span className="tmdb-helper-text">{t("discover.genreMatch")}</span>
              <button
                type="button"
                className={value.genreMatch === "any" ? "active" : ""}
                onClick={() => update("genreMatch", "any")}
              >
                {t("discover.matchAny")}
              </button>
              <button
                type="button"
                className={value.genreMatch === "all" ? "active" : ""}
                onClick={() => update("genreMatch", "all")}
              >
                {t("discover.matchAll")}
              </button>
            </div>
          </div>

          <div className="tmdb-filter-group">
            <FilterLabel>{t("discover.productionCountry")}</FilterLabel>
            <select value={value.originCountry} onChange={(event) => update("originCountry", event.target.value)}>
              <option value="">{t("discover.allCountries")}</option>
              {ORIGIN_COUNTRIES.map((country) => (
                <option key={country.value} value={country.value}>{country.label}</option>
              ))}
            </select>
          </div>
          <div className="tmdb-filter-group">
            <FilterLabel>{t("discover.language")}</FilterLabel>
            <select value={value.originalLanguage} onChange={(event) => update("originalLanguage", event.target.value)}>
              <option value="">{t("discover.allLanguages")}</option>
              {LANGUAGE_OPTIONS.map((language) => (
                <option key={language.value} value={language.value}>{language.label}</option>
              ))}
            </select>
          </div>
          <div className="tmdb-filter-group">
            <FilterLabel>{t("discover.minRating")}</FilterLabel>
            <div className="tmdb-range-control">
              <input
                type="range"
                min="0"
                max="10"
                step="0.1"
                value={value.voteAverageGte || 0}
                onChange={(event) => update("voteAverageGte", event.target.value === "0" ? "" : event.target.value)}
              />
              <output>{value.voteAverageGte || "0.0"}</output>
            </div>
          </div>
          <div className="tmdb-filter-group">
            <FilterLabel>{t("discover.minVotes")}</FilterLabel>
            <select value={value.voteCountGte} onChange={(event) => update("voteCountGte", event.target.value)}>
              <option value="">{t("discover.anyVotes")}</option>
              {[10, 50, 100, 500, 1000, 5000, 10000].map((count) => (
                <option key={count} value={count}>{count.toLocaleString()}+</option>
              ))}
            </select>
          </div>
          <div className="tmdb-filter-group">
            <FilterLabel>{t("discover.fromYear")}</FilterLabel>
            <input
              type="number"
              min="1900"
              max="2100"
              value={String(value.releaseDateGte || "").slice(0, 4)}
              placeholder="1900"
              onChange={(event) => update("releaseDateGte", event.target.value)}
            />
          </div>
          <div className="tmdb-filter-group">
            <FilterLabel>{t("discover.toYear")}</FilterLabel>
            <input
              type="number"
              min="1900"
              max="2100"
              value={String(value.releaseDateLte || "").slice(0, 4)}
              placeholder="2100"
              onChange={(event) => update("releaseDateLte", event.target.value)}
            />
          </div>

          <div className="tmdb-filter-group tmdb-filter-group--wide">
            <div className="tmdb-group-heading">
              <FilterLabel>{t("discover.whereToWatch")}</FilterLabel>
              <span className="tmdb-helper-text">{t("discover.tmdbAvailabilityHint")}</span>
            </div>
            <div className="tmdb-watch-row">
              <select value={value.watchRegion} onChange={(event) => update("watchRegion", event.target.value)}>
                {WATCH_REGIONS.map((region) => <option key={region} value={region}>{region}</option>)}
              </select>
              <button
                type="button"
                className={`tmdb-provider-trigger${providerOpen ? " active" : ""}`}
                onClick={() => setProviderOpen((current) => !current)}
              >
                {value.watchProviders ? `${splitIds(value.watchProviders).length} ${t("discover.servicesSelected")}` : t("discover.chooseServices")}
              </button>
              <div className="tmdb-availability-pills">
                {["", "flatrate", "free", "ads", "rent", "buy"].map((mode) => (
                  <button
                    type="button"
                    key={mode || "any"}
                    className={value.watchMonetizationTypes === mode ? "active" : ""}
                    onClick={() => update("watchMonetizationTypes", mode)}
                  >
                    {t(availabilityLabels[mode])}
                  </button>
                ))}
              </div>
            </div>
            <ProviderPicker
              apiKey={apiKey}
              mediaType={mediaType}
              region={value.watchRegion}
              value={value.watchProviders}
              onChange={(next) => update("watchProviders", next)}
              open={providerOpen}
            />
          </div>

          {mediaType === "tv" && (
            <div className="tmdb-filter-group">
              <FilterLabel>{t("discover.network")}</FilterLabel>
              <select value={value.networks} onChange={(event) => update("networks", event.target.value)}>
                <option value="">{t("discover.allNetworks")}</option>
                {NETWORK_OPTIONS.map((network) => (
                  <option key={network.id} value={network.id}>{network.name}</option>
                ))}
              </select>
            </div>
          )}

          <div className="tmdb-filter-group tmdb-filter-group--wide tmdb-filter-actions">
            <button type="button" className="btn btn-primary" onClick={() => applyAndClose(value)}>
              {t("discover.apply")}
            </button>
            {onReset && (
              <button type="button" className="btn btn-ghost" onClick={onReset}>
                {t("discover.resetPreset")}
              </button>
            )}
            <button type="button" className="btn btn-ghost" onClick={onClear}>
              {t("discover.clearAll")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
