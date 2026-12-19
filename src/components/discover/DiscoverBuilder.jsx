import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  activeFilters,
  clearFilter,
  FILTER_KEYS,
  supportsFilter,
} from "../../utils/discoveryModel.mjs";
import FilterIcon, { CaretIcon } from "./FilterIcons";
import {
  ChoicePopover,
  COUNTRY_CHOICES,
  FlagPopover,
  GenrePopover,
  KeywordPopover,
  LANGUAGE_CHOICES,
  NETWORK_CHOICES,
  ProvidersPopover,
  RangePopover,
  ReleaseDatePopover,
  ReleaseStatusPopover,
  VotesPopover,
} from "./FilterPopovers";

const FILTER_LABELS = {
  genre: "discover.builder.genre",
  keyword: "discover.builder.keyword",
  releaseDate: "discover.builder.releaseDate",
  rating: "discover.builder.rating",
  score: "discover.builder.score",
  votes: "discover.builder.votes",
  language: "discover.builder.language",
  country: "discover.builder.country",
  runtime: "discover.builder.runtime",
  providers: "discover.builder.whereToWatch",
  network: "discover.builder.network",
  adult: "discover.builder.adult",
  releaseStatus: "discover.builder.releaseStatus",
};

const range = (min, max, unit = "") => {
  const hasMin = min !== "" && min != null;
  const hasMax = max !== "" && max != null;
  if (hasMin && hasMax) return `${min} – ${max}${unit}`;
  if (hasMin) return `≥ ${min}${unit}`;
  if (hasMax) return `≤ ${max}${unit}`;
  return "";
};

/** Keys whose chip summarises a set of values, so the chip shows a count. */
const MULTI_KEYS = new Set(["genre", "keyword", "providers"]);

/** How many values a multi-select filter currently carries. */
function selectedCount(filter) {
  const values = filter?.values || {};
  if (filter.key === "providers") return values.providers?.length || 0;
  return (values.include?.length || 0) + (values.exclude?.length || 0);
}

function describe(filter, t, ctx) {
  const { values } = filter;
  switch (filter.key) {
    case "genre": {
      const parts = [];
      if (values.include.length) {
        parts.push(`${t("discover.builder.is")} ${values.include.join(", ")}`);
      }
      if (values.exclude.length) {
        parts.push(`${t("discover.builder.isNot")} ${values.exclude.join(", ")}`);
      }
      if (values.match === "all") parts.push(t("discover.builder.allRequired"));
      return parts.join(" · ");
    }
    case "releaseDate": {
      if (values.from && values.to) return `${values.from} → ${values.to}`;
      if (values.from) return `${t("discover.builder.from")} ${values.from}`;
      if (values.to) return `${t("discover.builder.until")} ${values.to}`;
      return "";
    }
    case "keyword": {
      const parts = [];
      if (values.include.length) {
        parts.push(`${t("discover.builder.is")} ${values.include.join(", ")}`);
      }
      if (values.exclude.length) {
        parts.push(`${t("discover.builder.isNot")} ${values.exclude.join(", ")}`);
      }
      return parts.join(" · ");
    }
    case "rating":
    case "score":
      return range(values.min, values.max);
    case "votes":
      return `≥ ${Number(values.min).toLocaleString()}`;
    case "language":
      return (
        (ctx.languageOptions || LANGUAGE_CHOICES).find(
          (entry) => entry.value === values.value,
        )?.label || values.value
      );
    case "country":
      return (
        (ctx.countryOptions || COUNTRY_CHOICES).find(
          (entry) => entry.value === values.value,
        )?.label || values.value
      );
    case "network":
      return (
        NETWORK_CHOICES.find((entry) => entry.value === values.value)?.label ||
        values.value
      );
    case "runtime":
      return range(values.min, values.max, ` ${t("discover.builder.minutes")}`);
    case "providers": {
      const names = values.providers.map((id) => ctx.providerNames?.[id] || `#${id}`);
      const parts = [names.join(", ")];
      if (values.monetization) {
        parts.push(t(`discover.availability.${values.monetization}`));
      }
      parts.push(values.region);
      return parts.filter(Boolean).join(" · ");
    }
    case "adult":
      return t("discover.builder.adultIncluded");
    case "releaseStatus":
      return t("discover.builder.includesUnreleased");
    default:
      return "";
  }
}

/**
 * Filter builder for the Discover page: every active filter is a chip with a
 * readable summary, and each chip opens its own editor.
 */
export default function DiscoverBuilder({
  mediaType,
  onMediaTypeChange,
  mode,
  onModeChange,
  model,
  onChange,
  onApply,
  onReset,
  canReset,
  genres,
  languageOptions = null,
  countryOptions = null,
  apiKey,
  hasMdblistKey,
  backend,
  presets,
  onPreset,
  onBackendChange,
  showBackendSwitch = true,
  availableFilters = null,
  filterLabels = null,
  ratingHint = null,
  mediaTypeOptions = null,
  query,
  onQueryChange,
  searchYear,
  onSearchYearChange,
  onSearchSubmit,
  loading,
}) {
  const { t } = useTranslation();
  const labels = useMemo(
    () => ({ ...FILTER_LABELS, ...(filterLabels || {}) }),
    [filterLabels],
  );
  const [openKey, setOpenKey] = useState(null);
  const editor = useRef(null);
  const beforeEdit = useRef(null);
  const [providerNames, setProviderNames] = useState({});

  const genreNames = useMemo(
    () =>
      Object.fromEntries((genres || []).map((genre) => [String(genre.id), genre.name])),
    [genres],
  );

  const active = useMemo(
    () =>
      activeFilters(model, {
        genreNames,
        mediaType,
        languageOptions,
        countryOptions,
      }),
    [model, genreNames, mediaType, languageOptions, countryOptions],
  );

  const activeByKey = useMemo(
    () => Object.fromEntries(active.map((filter) => [filter.key, filter])),
    [active],
  );

  useEffect(() => {
    if (!openKey) return;
    const trigger = editor.current?.querySelector(".db-chip");
    const popup = editor.current?.querySelector(".db-popover");
    const position = () => {
      if (!popup || !trigger) return;
      const bounds = trigger.getBoundingClientRect();
      popup.style.left = `${Math.min(0, window.innerWidth - bounds.left - popup.offsetWidth - 20)}px`;
      const below = window.innerHeight - bounds.bottom - 24;
      const above = bounds.top - 24;
      const up = below < 350 && above > below;
      popup.style.top = up ? "auto" : "calc(100% + 8px)";
      popup.style.bottom = up ? "calc(100% + 8px)" : "auto";
      popup.style.maxHeight = `${Math.max(160, Math.min(540, up ? above : below))}px`;
    };
    position();
    const observer = new ResizeObserver(position);
    if (trigger) observer.observe(trigger);
    window.addEventListener("resize", position);
    document.addEventListener("scroll", position, true);
    const close = (event) => {
      if (event.type === "keydown" && event.key !== "Escape") return;
      if (event.type === "pointerdown" && editor.current?.contains(event.target))
        return;
      if (event.key === "Escape") trigger?.focus();
      onChange(beforeEdit.current);
      setOpenKey(null);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      observer.disconnect();
      document.removeEventListener("scroll", position, true);
      window.removeEventListener("resize", position);
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [openKey, onChange]);

  // The popover header names the media type being filtered, not "Content".
  const typeKind = t(
    mediaType === "tv"
      ? "discover.builder.typeSeries"
      : mediaType === "movie"
        ? "discover.builder.typeMovies"
        : "discover.builder.typeAll",
  );

  // An explicit list is authoritative: list and search views offer exactly the
  // filters they can apply locally, whatever the backend supports.
  const available = useMemo(() => {
    if (availableFilters) {
      return FILTER_KEYS.filter((key) => availableFilters.includes(key));
    }
    return FILTER_KEYS.filter((key) => supportsFilter(backend, key, mediaType));
  }, [backend, mediaType, availableFilters]);

  const setDraft = (next) => onChange(next);

  const commit = (next = model) => {
    onApply(next);
    setOpenKey(null);
  };

  const removeFilter = (key) => {
    const next = clearFilter(model, key);
    setOpenKey(null);
    onChange(next);
    onApply(next);
  };

  const clearAll = () => {
    let next = model;
    for (const { key } of active) {
      next = clearFilter(next, key);
    }
    setOpenKey(null);
    onChange(next);
    onApply(next);
  };

  const renderPopover = (key) => {
    const common = {
      model,
      onChange: setDraft,
      onRemove: () => removeFilter(key),
      onDone: () => commit(model),
    };
    switch (key) {
      case "genre":
        return <GenrePopover {...common} kind={typeKind} genres={genres || []} />;
      case "keyword":
        return <KeywordPopover {...common} kind={typeKind} apiKey={apiKey} />;
      case "releaseDate":
        return <ReleaseDatePopover {...common} />;
      case "rating":
        return (
          <RangePopover
            {...common}
            title={t(labels.rating)}
            kind={t("discover.builder.ratings")}
            minKey="ratingMin"
            maxKey="ratingMax"
            min={0}
            max={10}
            step={0.5}
            hint={t(ratingHint || "discover.builder.ratingHint")}
          />
        );
      case "score":
        return (
          <RangePopover
            {...common}
            title={t("discover.builder.score")}
            kind={t("discover.builder.ratings")}
            minKey="scoreMin"
            maxKey="scoreMax"
            min={0}
            max={100}
            step={1}
            hint={t("discover.builder.scoreHint")}
          />
        );
      case "votes":
        return <VotesPopover {...common} />;
      case "runtime":
        return (
          <RangePopover
            {...common}
            title={t("discover.builder.runtime")}
            kind={typeKind}
            minKey="runtimeMin"
            maxKey="runtimeMax"
            min={0}
            max={600}
            step={5}
            unit={` ${t("discover.builder.minutes")}`}
          />
        );
      case "language":
        return (
          <ChoicePopover
            {...common}
            title={t("discover.builder.language")}
            kind={typeKind}
            options={languageOptions?.length ? languageOptions : LANGUAGE_CHOICES}
            valueKey="language"
          />
        );
      case "country":
        return (
          <ChoicePopover
            {...common}
            title={t("discover.builder.country")}
            kind={typeKind}
            options={countryOptions?.length ? countryOptions : COUNTRY_CHOICES}
            valueKey="country"
          />
        );
      case "network":
        return (
          <ChoicePopover
            {...common}
            title={t("discover.builder.network")}
            kind={typeKind}
            options={NETWORK_CHOICES}
            apiKey={apiKey}
            valueKey="network"
          />
        );
      case "providers":
        return (
          <ProvidersPopover
            {...common}
            mediaType={mediaType}
            apiKey={apiKey}
            onProviderNames={setProviderNames}
          />
        );
      case "adult":
        return (
          <FlagPopover
            {...common}
            title={t("discover.builder.adult")}
            kind={typeKind}
            label={t("discover.builder.includeAdult")}
            valueKey="includeAdult"
          />
        );
      case "releaseStatus":
        return <ReleaseStatusPopover {...common} />;
      default:
        return null;
    }
  };

  return (
    <div className="discover-builder">
      {/* ── Row 1: type switch, mode tabs, backend switch ── */}
      <div className="db-toolbar">
        {onMediaTypeChange && (
          <div className="db-segmented db-segmented--types" role="group">
            {(mediaTypeOptions || ["movie", "tv"]).map((type) => (
              <button
                type="button"
                key={type}
                className={mediaType === type ? "active" : ""}
                aria-pressed={mediaType === type}
                onClick={() => onMediaTypeChange(type)}
              >
                {t(
                  type === "all"
                    ? "discover.builder.allTypes"
                    : type === "tv"
                      ? "common.series"
                      : "common.movie",
                )}
              </button>
            ))}
          </div>
        )}

        <div className="db-segmented" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "browse"}
            className={mode === "browse" ? "active" : ""}
            onClick={() => onModeChange("browse")}
          >
            {t("discover.builder.builderTab")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "search"}
            className={mode === "search" ? "active" : ""}
            onClick={() => onModeChange("search")}
          >
            {t("discover.builder.searchTab")}
          </button>
        </div>

        {showBackendSwitch && hasMdblistKey && (
          <div
            className="db-segmented db-segmented--backend"
            role="group"
            aria-label={t("discover.builder.source")}
          >
            <button
              type="button"
              className={backend === "tmdb" ? "active" : ""}
              aria-pressed={backend === "tmdb"}
              onClick={() => onBackendChange("tmdb")}
            >
              TMDB
            </button>
            <button
              type="button"
              className={backend === "mdblist" ? "active" : ""}
              aria-pressed={backend === "mdblist"}
              onClick={() => onBackendChange("mdblist")}
            >
              MDBList
            </button>
          </div>
        )}
      </div>

      {/* ── Row 2: search form, then the filter chips ── */}
      {mode === "search" && (
        <form
          className="db-search"
          onSubmit={(event) => {
            event.preventDefault();
            onSearchSubmit();
          }}
        >
          <input
            className="db-input db-search__input"
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            placeholder={t("discover.builder.searchPlaceholder")}
          />
          <input
            className="db-input db-search__year"
            type="number"
            min="1870"
            max="2100"
            value={searchYear}
            placeholder={t("discover.builder.year")}
            onChange={(event) => onSearchYearChange(event.target.value)}
          />
          <button type="submit" className="db-btn db-btn--primary" disabled={loading}>
            {t("discover.builder.search")}
          </button>
          <button
            type="button"
            className="db-btn db-btn--ghost"
            onClick={() => {
              onQueryChange("");
              onSearchYearChange("");
              onSearchSubmit(true);
            }}
          >
            {t("discover.builder.clear")}
          </button>
        </form>
      )}

      {mode === "browse" || availableFilters ? (
        <>
          <div className="db-chips-row">
            <div className="db-chips">
              {available.map((key) => {
                const filter = activeByKey[key];
                const label = t(labels[key]);
                const summary = filter
                  ? describe(filter, t, {
                      providerNames,
                      languageOptions,
                      countryOptions,
                    })
                  : "";
                const count = filter && MULTI_KEYS.has(key) ? selectedCount(filter) : 0;
                const isOpen = openKey === key;
                return (
                  <div className="db-chip-wrap" key={key} ref={isOpen ? editor : null}>
                    <button
                      type="button"
                      className={`db-chip${filter ? " db-chip--active" : ""}${
                        isOpen ? " db-chip--open" : ""
                      }`}
                      onClick={() => {
                        if (isOpen) onChange(beforeEdit.current);
                        else beforeEdit.current = model;
                        setOpenKey(isOpen ? null : key);
                      }}
                      aria-expanded={isOpen}
                    >
                      <FilterIcon filter={key} />
                      <span className="db-chip__label">{label}</span>
                      {count > 0 ? (
                        <span className="db-chip__count" title={summary || undefined}>
                          {count}
                        </span>
                      ) : (
                        <span className="db-chip__value">
                          {summary || <CaretIcon />}
                        </span>
                      )}
                    </button>
                    {filter && (
                      <button
                        type="button"
                        className="db-chip__remove"
                        aria-label={`${t("discover.builder.remove")} ${label}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          removeFilter(key);
                        }}
                      >
                        ×
                      </button>
                    )}
                    {isOpen && renderPopover(key)}
                  </div>
                );
              })}

              {active.length > 0 && (
                <button type="button" className="db-link" onClick={clearAll}>
                  {t("discover.builder.clearAll")}
                </button>
              )}
            </div>

            {canReset && (
              <button
                type="button"
                className="db-btn db-btn--ghost db-reset"
                onClick={onReset}
              >
                {t("discover.builder.reset")}
              </button>
            )}
          </div>

          {mode === "browse" && presets?.length > 0 && (
            <div className="db-presets">
              <span className="db-presets__caption">{t("discover.presets.title")}</span>
              {presets.map((preset) => (
                <button
                  type="button"
                  key={preset.id}
                  className="db-pill"
                  onClick={() => {
                    setOpenKey(null);
                    onPreset(preset);
                  }}
                >
                  {t(preset.labelKey)}
                </button>
              ))}
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}

/**
 * Sort control for the results line ("54 results · Sort: Popularity ↓").
 * It lives beside the result count so the toolbar keeps no dead gap.
 */
export function DiscoverSort({ model, onChange, onApply, sortOptions, sortHint }) {
  const { t } = useTranslation();
  const orderLabel = t(
    model.order === "asc"
      ? "discover.builder.ascending"
      : "discover.builder.descending",
  );

  return (
    <div className="db-sort db-sort--inline">
      <span className="db-sort__label">{t("discover.resultsSort")}</span>
      <select
        className="db-select"
        aria-label={t("discover.sortLabel")}
        value={model.sort}
        onChange={(event) => {
          const sort = event.target.value;
          const next = { ...model, sort, order: sort === "title" ? "asc" : "desc" };
          onChange(next);
          onApply(next);
        }}
      >
        {(sortOptions || []).map((option) => (
          <option key={option.key} value={option.key}>
            {t(option.labelKey)}
          </option>
        ))}
      </select>
      {sortHint && <span className="db-hint db-sort__hint">{sortHint}</span>}
      {!["rank", "random"].includes(model.sort) && (
        <button
          type="button"
          className="db-icon-btn"
          title={orderLabel}
          aria-label={orderLabel}
          onClick={() => {
            const next = {
              ...model,
              order: model.order === "asc" ? "desc" : "asc",
            };
            onChange(next);
            onApply(next);
          }}
        >
          {model.order === "asc" ? "↑" : "↓"}
        </button>
      )}
    </div>
  );
}
