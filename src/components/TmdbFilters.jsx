import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { tmdbFetch } from "../utils/api";
import {
  getDiscoverSorts,
  MOVIE_GENRES,
  ORIGIN_COUNTRIES,
  TV_GENRES,
  WATCH_REGIONS,
} from "../utils/discovery.mjs";

const inputStyle = {
  minWidth: 120,
  flex: "1 1 140px",
  background: "var(--surface2)",
  color: "var(--text)",
  border: "1px solid var(--border)",
  borderRadius: 6,
  padding: "9px 10px",
  fontFamily: "var(--font-body)",
  fontSize: 13,
};

export default function TmdbFilters({
  mediaType,
  value,
  onChange,
  onApply,
  onClear,
  apiKey,
}) {
  const { t } = useTranslation();
  const defaultGenres = useMemo(
    () => (mediaType === "tv" ? TV_GENRES : MOVIE_GENRES),
    [mediaType],
  );
  const sorts = useMemo(() => getDiscoverSorts(mediaType), [mediaType]);
  const [genres, setGenres] = useState(defaultGenres);
  const [providers, setProviders] = useState([]);

  useEffect(() => {
    setGenres(defaultGenres);
    setProviders([]);
    if (!apiKey) return undefined;
    const controller = new AbortController();
    tmdbFetch(`/genre/${mediaType}/list`, apiKey, { signal: controller.signal })
      .then((data) => {
        if (Array.isArray(data?.genres) && data.genres.length > 0) {
          setGenres(data.genres);
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [apiKey, defaultGenres, mediaType]);

  useEffect(() => {
    if (!apiKey) return undefined;
    const controller = new AbortController();
    tmdbFetch(
      `/watch/providers/${mediaType}?watch_region=${value.watchRegion}`,
      apiKey,
      { signal: controller.signal },
    )
      .then((data) => {
        if (Array.isArray(data?.results)) setProviders(data.results);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [apiKey, mediaType, value.watchRegion]);

  const update = (key, next) => onChange({ ...value, [key]: next });
  const toggleGenre = (key, id) => {
    const current = String(value[key] || "")
      .split(",")
      .filter(Boolean);
    const next = current.includes(String(id))
      ? current.filter((item) => item !== String(id))
      : [...current, String(id)];
    update(key, next.join(","));
  };

  return (
    <div className="tmdb-filters">
      <div className="tmdb-filters-row">
        <label className="tmdb-filter-field">
          <span>{t("discover.sort")}</span>
          <select
            value={value.sortBy}
            onChange={(e) => update("sortBy", e.target.value)}
            style={inputStyle}
          >
            {sorts.map((sort) => (
              <option key={sort} value={sort}>
                {t(`discover.sorts.${sort}`, sort)}
              </option>
            ))}
          </select>
        </label>
        <label className="tmdb-filter-field">
          <span>{t("discover.country")}</span>
          <select
            value={value.originCountry}
            onChange={(e) => update("originCountry", e.target.value)}
            style={inputStyle}
          >
            <option value="">{t("discover.allCountries")}</option>
            {ORIGIN_COUNTRIES.map((country) => (
              <option key={country.value} value={country.value}>
                {country.label}
              </option>
            ))}
          </select>
        </label>
        <label className="tmdb-filter-field">
          <span>{t("discover.language")}</span>
          <input
            value={value.originalLanguage}
            onChange={(e) => update("originalLanguage", e.target.value)}
            placeholder="ko, en…"
            maxLength={5}
            style={inputStyle}
          />
        </label>
        <label className="tmdb-filter-field">
          <span>{t("discover.region")}</span>
          <select
            value={value.watchRegion}
            onChange={(e) => update("watchRegion", e.target.value)}
            style={inputStyle}
          >
            {WATCH_REGIONS.map((region) => (
              <option key={region} value={region}>
                {region}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="tmdb-filter-field tmdb-filter-field--wide">
        <span>{t("discover.genres")}</span>
        <div className="tmdb-chip-list">
          {genres.map((genre) => {
            const active = String(value.withGenres || "")
              .split(/[,|]/)
              .includes(String(genre.id));
            return (
              <button
                type="button"
                key={genre.id}
                className={`tmdb-chip${active ? " active" : ""}`}
                onClick={() => toggleGenre("withGenres", genre.id)}
              >
                {genre.name}
              </button>
            );
          })}
        </div>
      </div>

      <div className="tmdb-filter-field tmdb-filter-field--wide">
        <span>{t("discover.excludeGenres")}</span>
        <div className="tmdb-chip-list">
          {genres.map((genre) => {
            const active = String(value.withoutGenres || "")
              .split(/[,|]/)
              .includes(String(genre.id));
            return (
              <button
                type="button"
                key={`exclude-${genre.id}`}
                className={`tmdb-chip tmdb-chip--exclude${active ? " active" : ""}`}
                onClick={() => toggleGenre("withoutGenres", genre.id)}
              >
                {genre.name}
              </button>
            );
          })}
        </div>
      </div>

      <div className="tmdb-filters-row">
        <label className="tmdb-filter-field">
          <span>{t("discover.minRating")}</span>
          <input
            type="number"
            min="0"
            max="10"
            step="0.1"
            value={value.voteAverageGte}
            onChange={(e) => update("voteAverageGte", e.target.value)}
            placeholder="0"
            style={inputStyle}
          />
        </label>
        <label className="tmdb-filter-field">
          <span>{t("discover.minVotes")}</span>
          <input
            type="number"
            min="0"
            value={value.voteCountGte}
            onChange={(e) => update("voteCountGte", e.target.value)}
            placeholder="0"
            style={inputStyle}
          />
        </label>
        <label className="tmdb-filter-field">
          <span>{t("discover.fromYear")}</span>
          <input
            type="number"
            min="1900"
            max="2100"
            value={value.releaseDateGte}
            onChange={(e) => update("releaseDateGte", e.target.value)}
            placeholder="1900"
            style={inputStyle}
          />
        </label>
        <label className="tmdb-filter-field">
          <span>{t("discover.toYear")}</span>
          <input
            type="number"
            min="1900"
            max="2100"
            value={value.releaseDateLte}
            onChange={(e) => update("releaseDateLte", e.target.value)}
            placeholder="2100"
            style={inputStyle}
          />
        </label>
        <label className="tmdb-filter-field">
          <span>{t("discover.providers")}</span>
          <select
            multiple
            size="4"
            value={String(value.watchProviders || "").split("|").filter(Boolean)}
            onChange={(e) =>
              update(
                "watchProviders",
                [...e.target.selectedOptions]
                  .map((option) => option.value)
                  .filter(Boolean)
                  .join("|"),
              )
            }
            style={inputStyle}
          >
            <option value="">{t("discover.allProviders")}</option>
            {providers.map((provider) => (
              <option key={provider.provider_id} value={provider.provider_id}>
                {provider.provider_name}
              </option>
            ))}
          </select>
        </label>
        <label className="tmdb-filter-field">
          <span>{t("discover.monetization")}</span>
          <select
            value={value.watchMonetizationTypes}
            onChange={(e) => update("watchMonetizationTypes", e.target.value)}
            style={inputStyle}
          >
            <option value="">{t("discover.anyAvailability")}</option>
            <option value="flatrate">{t("discover.flatRate")}</option>
            <option value="free">{t("discover.free")}</option>
            <option value="ads">{t("discover.withAds")}</option>
            <option value="rent">{t("discover.rent")}</option>
            <option value="buy">{t("discover.buy")}</option>
          </select>
        </label>
        <label className="tmdb-filter-field">
          <span>{t("discover.networks")}</span>
          <input
            value={value.networks}
            onChange={(e) => update("networks", e.target.value)}
            placeholder="TMDB network IDs"
            style={inputStyle}
          />
        </label>
      </div>

      <div className="tmdb-filters-actions">
        <button type="button" className="btn btn-primary" onClick={onApply}>
          {t("discover.apply")}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onClear}>
          {t("discover.clear")}
        </button>
        <span className="tmdb-filter-hint">{t("discover.providerHint")}</span>
      </div>
    </div>
  );
}
