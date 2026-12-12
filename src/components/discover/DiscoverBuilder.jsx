import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  activeFilters,
  clearFilter,
  FILTER_KEYS,
  sortOptionsFor,
  supportsFilter,
} from "../../utils/discoveryModel.mjs";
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
      const names = values.providers.map(
        (id) => ctx.providerNames?.[id] || `#${id}`,
      );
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
  sortOptions: sortOptionsProp = null,
  sortHint = null,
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
  const [addedKeys, setAddedKeys] = useState([]);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);
  const [providerNames, setProviderNames] = useState({});

  const genreNames = useMemo(
    () =>
      Object.fromEntries(
        (genres || []).map((genre) => [String(genre.id), genre.name]),
      ),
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

  // Chips = active filters plus filters the user added but has not filled in yet.
  const chips = useMemo(() => {
    const keys = [...new Set([...active.map((f) => f.key), ...addedKeys])];
    return keys.map((key) => ({
      key,
      filter: activeByKey[key] || null,
    }));
  }, [active, addedKeys, activeByKey]);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const close = (event) => {
      if (!menuRef.current?.contains(event.target)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [menuOpen]);

  const sorts = useMemo(
    () => sortOptionsProp || sortOptionsFor(backend, mediaType),
    [sortOptionsProp, backend, mediaType],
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
    setAddedKeys((previous) => previous.filter((entry) => entry !== key));
    setOpenKey(null);
    onChange(next);
    onApply(next);
  };

  const addFilter = (key) => {
    setMenuOpen(false);
    if (!addedKeys.includes(key)) setAddedKeys((previous) => [...previous, key]);
    setOpenKey(key);
  };

  const copyAll = () => {
    const payload = {
      backend,
      mediaType,
      ...Object.fromEntries(
        active.map((filter) => [filter.key, filter.values]),
      ),
      sort: model.sort,
      order: model.order,
    };
    navigator.clipboard?.writeText(JSON.stringify(payload, null, 2)).catch(() => {});
  };

  const clearAll = () => {
    let next = model;
    for (const key of [...active.map((filter) => filter.key), ...addedKeys]) {
      next = clearFilter(next, key);
    }
    setAddedKeys([]);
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
        return <GenrePopover {...common} genres={genres || []} />;
      case "keyword":
        return <KeywordPopover {...common} apiKey={apiKey} />;
      case "releaseDate":
        return <ReleaseDatePopover {...common} />;
      case "rating":
        return (
          <RangePopover
            {...common}
            title={t("discover.builder.rating")}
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
            kind={t("discover.builder.content")}
            minKey="runtimeMin"
            maxKey="runtimeMax"
            min={0}
            max={300}
            step={5}
            unit={` ${t("discover.builder.minutes")}`}
          />
        );
      case "language":
        return (
          <ChoicePopover
            {...common}
            title={t("discover.builder.language")}
            kind={t("discover.builder.content")}
            options={languageOptions?.length ? languageOptions : LANGUAGE_CHOICES}
            valueKey="language"
          />
        );
      case "country":
        return (
          <ChoicePopover
            {...common}
            title={t("discover.builder.country")}
            kind={t("discover.builder.content")}
            options={countryOptions?.length ? countryOptions : COUNTRY_CHOICES}
            valueKey="country"
          />
        );
      case "network":
        return (
          <ChoicePopover
            {...common}
            title={t("discover.builder.network")}
            kind={t("discover.builder.content")}
            options={NETWORK_CHOICES}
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
            kind={t("discover.builder.content")}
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
      {/* ── Row 1: type, mode, sort ── */}
      <div className="db-toolbar">
        {onMediaTypeChange && (
          <div className="db-segmented db-segmented--types" role="group">
            {(mediaTypeOptions || ["movie", "tv"]).map((type) => (
              <button
                type="button"
                key={type}
                className={mediaType === type ? "active" : ""}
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
              onClick={() => onBackendChange("tmdb")}
            >
              TMDB
            </button>
            <button
              type="button"
              className={backend === "mdblist" ? "active" : ""}
              onClick={() => onBackendChange("mdblist")}
            >
              MDBList
            </button>
          </div>
        )}

        {mode === "browse" && (
          <div className="db-sort">
            <select
              className="db-select"
              value={model.sort}
              onChange={(event) => {
                const next = { ...model, sort: event.target.value };
                onChange(next);
                onApply(next);
              }}
            >
              {sorts.map((option) => (
                <option key={option.key} value={option.key}>
                  {t(option.labelKey)}
                </option>
              ))}
            </select>
            {sortHint && <span className="db-hint db-sort__hint">{sortHint}</span>}
            <button
              type="button"
              className="db-icon-btn"
              title={t(
                model.order === "asc"
                  ? "discover.builder.ascending"
                  : "discover.builder.descending",
              )}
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
            }}
          >
            {t("discover.builder.clear")}
          </button>
        </form>
      )}

      {mode === "browse" || availableFilters ? (
        <>
          <div className="db-chips">
            <div className="db-menu-wrap" ref={menuRef}>
              <button
                type="button"
                className="db-add"
                onClick={() => setMenuOpen((open) => !open)}
                aria-expanded={menuOpen}
              >
                + {t("discover.builder.addFilter")}
              </button>
              {menuOpen && (
                <div className="db-menu" role="menu">
                  {available.map((key) => (
                    <button
                      type="button"
                      role="menuitem"
                      key={key}
                      onClick={() => addFilter(key)}
                    >
                      {t(labels[key])}
                    </button>
                  ))}
                  {!hasMdblistKey && (
                    <div className="db-menu__note">
                      {t("discover.builder.mdblistKeyHint")}
                    </div>
                  )}
                </div>
              )}
            </div>

            {chips.map(({ key, filter }) => {
              const label = t(labels[key]);
              const summary = filter
                ? describe(filter, t, {
                    providerNames,
                    languageOptions,
                    countryOptions,
                  })
                : "";
              const isOpen = openKey === key;
              return (
                <div className="db-chip-wrap" key={key}>
                  <button
                    type="button"
                    className={`db-chip${filter ? " db-chip--active" : ""}${
                      isOpen ? " db-chip--open" : ""
                    }`}
                    onClick={() => setOpenKey(isOpen ? null : key)}
                    aria-expanded={isOpen}
                  >
                    <span className="db-chip__label">{label}</span>
                    <span className="db-chip__value">
                      {summary || t("discover.builder.choose")}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="db-chip__remove"
                    aria-label={t("discover.builder.remove")}
                    onClick={(event) => {
                      event.stopPropagation();
                      removeFilter(key);
                    }}
                  >
                    ×
                  </button>
                  {isOpen && renderPopover(key)}
                </div>
              );
            })}

            {chips.length > 0 && (
              <>
                <button type="button" className="db-link" onClick={copyAll}>
                  {t("discover.builder.copyAll")}
                </button>
                <button type="button" className="db-link" onClick={clearAll}>
                  {t("discover.builder.clearAll")}
                </button>
              </>
            )}

            <span className="db-spacer" />
            {canReset && (
              <button type="button" className="db-btn db-btn--ghost" onClick={onReset}>
                {t("discover.builder.reset")}
              </button>
            )}
            {/* In search mode the form above owns Search / Clear; a second
                button here would fire the same query twice. */}
            {mode !== "search" && (
              <button
                type="button"
                className="db-btn db-btn--primary"
                onClick={() => commit(model)}
                disabled={loading}
              >
                {t("discover.builder.search")}
              </button>
            )}
          </div>

          {mode === "browse" && presets?.length > 0 && (
            <div className="db-presets">
              <span className="db-presets__caption">
                {t("discover.presets.title")}
              </span>
              {presets.map((preset) => (
                <button
                  type="button"
                  key={preset.id}
                  className="db-pill"
                  onClick={() => {
                    setAddedKeys([]);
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
