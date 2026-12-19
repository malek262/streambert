import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { tmdbFetch } from "../../utils/api";
import ProviderMark from "../ProviderMark";
import { localDate, localDaysAgo } from "../../utils/dates.mjs";
import { rangeFill } from "../../utils/visualControls.mjs";
import DateRangePicker from "../DateRangePicker";
import {
  LANGUAGE_OPTIONS,
  NETWORK_OPTIONS,
  ORIGIN_COUNTRIES,
  WATCH_REGIONS,
} from "../../utils/discovery.mjs";

// ── Shared popover shell ─────────────────────────────────────────────────────

/**
 * A scrolling option list that fades at its bottom edge while there is more to
 * scroll, so a list never ends on a hairline scrollbar mid-row.
 */
function OptionsList({ children }) {
  const list = useRef(null);
  const [fade, setFade] = useState(false);

  useEffect(() => {
    const node = list.current;
    if (!node) return undefined;
    const update = () => {
      const more = node.scrollHeight > node.clientHeight + 1;
      const atEnd = node.scrollTop + node.clientHeight >= node.scrollHeight - 1;
      setFade(more && !atEnd);
    };
    update();
    node.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => {
      node.removeEventListener("scroll", update);
      observer.disconnect();
    };
  });

  return (
    <div ref={list} className={`db-options${fade ? " db-options--fade" : ""}`}>
      {children}
    </div>
  );
}

/** One row of a multi-select list: a real 16px checkbox plus a clamped label. */
function CheckOption({ checked, onToggle, label, children }) {
  return (
    <label className={`db-option db-option--check${checked ? " active" : ""}`}>
      <input
        type="checkbox"
        className="db-option__box"
        checked={checked}
        onChange={onToggle}
      />
      {children}
      <span className="db-option__label" title={label}>
        {label}
      </span>
    </label>
  );
}

function PopoverShell({ title, kind, onRemove, onDone, invalid, children }) {
  const { t } = useTranslation();
  return (
    <div className="db-popover" role="dialog" aria-label={title}>
      <div className="db-popover__head">
        <span className="db-popover__title">{title}</span>
        {kind && <span className="db-popover__kind">{kind}</span>}
      </div>
      <div className="db-popover__body">{children}</div>
      {invalid && (
        <div role="alert" className="db-range-error">
          {t("discover.invalidRange")}
        </div>
      )}
      <div className="db-popover__foot">
        <button type="button" className="db-link db-link--danger" onClick={onRemove}>
          {t("discover.builder.clear")}
        </button>
        <span className="db-popover__spacer" />
        <button type="button" className="db-done" disabled={invalid} onClick={onDone}>
          {t("discover.apply")}
        </button>
      </div>
    </div>
  );
}

// ── Genre ────────────────────────────────────────────────────────────────────

export function GenrePopover({ model, genres, kind, onChange, onRemove, onDone }) {
  const { t } = useTranslation();
  const [mode, setMode] = useState(
    model.genresExclude.length && !model.genresInclude.length ? "exclude" : "include",
  );
  const [filter, setFilter] = useState("");

  const key = mode === "exclude" ? "genresExclude" : "genresInclude";
  const selected = model[key];

  const visible = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    if (!needle) return genres;
    return genres.filter((genre) => String(genre.name).toLowerCase().includes(needle));
  }, [genres, filter]);

  const toggle = (id) => {
    const value = String(id);
    const next = selected.includes(value)
      ? selected.filter((entry) => entry !== value)
      : [...selected, value];
    onChange({ ...model, [key]: next });
  };

  return (
    <PopoverShell
      title={t("discover.builder.genre")}
      kind={kind}
      onRemove={onRemove}
      onDone={onDone}
    >
      <div className="db-segmented">
        <button
          type="button"
          className={mode === "include" ? "active" : ""}
          onClick={() => setMode("include")}
        >
          {t("discover.builder.is")}
        </button>
        <button
          type="button"
          className={mode === "exclude" ? "active exclude" : ""}
          onClick={() => setMode("exclude")}
        >
          {t("discover.builder.isNot")}
        </button>
      </div>

      <input
        className="db-input"
        value={filter}
        onChange={(event) => setFilter(event.target.value)}
        placeholder={t("discover.builder.filterOptions")}
      />

      <OptionsList>
        {visible.map((genre) => {
          const id = String(genre.id);
          const checked = selected.includes(id);
          return (
            <CheckOption
              key={id}
              checked={checked}
              onToggle={() => toggle(id)}
              label={genre.name}
            />
          );
        })}
        {visible.length === 0 && (
          <span className="db-empty">{t("discover.builder.noOptions")}</span>
        )}
      </OptionsList>

      <label className="db-check">
        <input
          type="checkbox"
          checked={model.genreMatch === "all"}
          onChange={(event) =>
            onChange({ ...model, genreMatch: event.target.checked ? "all" : "any" })
          }
        />
        {t("discover.builder.mustHaveAll")}
      </label>
    </PopoverShell>
  );
}

// ── Ranges (rating / score / runtime) ────────────────────────────────────────

export function RangePopover({
  title,
  kind,
  model,
  minKey,
  maxKey,
  min = 0,
  max = 10,
  step = 0.5,
  unit = "",
  hint,
  onChange,
  onRemove,
  onDone,
}) {
  const { t } = useTranslation();
  const low = model[minKey];
  const high = model[maxKey];
  const number = (value) => (value === "" ? "" : Number(value));

  return (
    <PopoverShell
      title={unit ? `${title} (${unit.trim()})` : title}
      kind={kind}
      onRemove={onRemove}
      invalid={
        (low !== "" && high !== "" && Number(low) > Number(high)) ||
        [low, high].some((value) => value !== "" && (value < min || value > max))
      }
      onDone={onDone}
    >
      <div className="db-range-grid">
        <label className="db-field">
          <span>{t("discover.builder.atLeast")}</span>
          <input
            type="number"
            className="db-input"
            min={min}
            max={max}
            step={step}
            value={low}
            placeholder={String(min)}
            onChange={(event) =>
              onChange({ ...model, [minKey]: number(event.target.value) })
            }
          />
          <input
            type="range"
            aria-label={t("discover.builder.atLeast")}
            style={{ "--fill": rangeFill(low === "" ? min : low, min, max) }}
            min={min}
            max={max}
            step={step}
            value={low === "" ? min : low}
            onChange={(event) =>
              onChange({ ...model, [minKey]: number(event.target.value) })
            }
          />
        </label>
        <label className="db-field">
          <span>{t("discover.builder.atMost")}</span>
          <input
            type="number"
            className="db-input"
            min={min}
            max={max}
            step={step}
            value={high}
            placeholder={String(max)}
            onChange={(event) =>
              onChange({ ...model, [maxKey]: number(event.target.value) })
            }
          />
          <input
            type="range"
            aria-label={t("discover.builder.atMost")}
            style={{ "--fill": rangeFill(high === "" ? max : high, min, max) }}
            min={min}
            max={max}
            step={step}
            value={high === "" ? max : high}
            onChange={(event) =>
              onChange({ ...model, [maxKey]: number(event.target.value) })
            }
          />
        </label>
      </div>
      {hint && <p className="db-hint">{hint}</p>}
    </PopoverShell>
  );
}

// ── Release date ─────────────────────────────────────────────────────────────

const DATE_SHORTCUTS = [
  { id: "30d", days: 30 },
  { id: "90d", days: 90 },
  { id: "1y", days: 365 },
  { id: "3y", days: 365 * 3 },
  { id: "10y", days: 365 * 10 },
];

export function ReleaseDatePopover({ model, onChange, onRemove, onDone }) {
  const { t } = useTranslation();
  const from =
    model.releaseFrom.length === 4 ? `${model.releaseFrom}-01-01` : model.releaseFrom;
  const to =
    model.releaseTo.length === 4 ? `${model.releaseTo}-12-31` : model.releaseTo;
  const changeDates = (releaseFrom, releaseTo) =>
    onChange({ ...model, releaseFrom, releaseTo });

  return (
    <PopoverShell
      title={t("discover.builder.releaseDate")}
      kind={t("discover.builder.dates")}
      onRemove={onRemove}
      invalid={Boolean(from && to && from > to)}
      onDone={onDone}
    >
      <DateRangePicker from={from} to={to} onChange={changeDates} />
      <div className="db-shortcuts">
        {DATE_SHORTCUTS.map((shortcut) => (
          <button
            type="button"
            key={shortcut.id}
            className="db-pill"
            onClick={() => changeDates(localDaysAgo(shortcut.days), localDate())}
          >
            {t(`discover.builder.last.${shortcut.id}`)}
          </button>
        ))}
      </div>
    </PopoverShell>
  );
}

// ── Single choice (language / country / network) ─────────────────────────────

export function ChoicePopover({
  apiKey,
  title,
  kind,
  options,
  valueKey,
  model,
  onChange,
  onRemove,
  onDone,
}) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState("");
  const [logos, setLogos] = useState({});

  useEffect(() => {
    if (!apiKey || valueKey !== "network") return;
    const controller = new AbortController();
    const { signal } = controller;
    const queue = options.values();
    const fetchLogos = async () => {
      for (const { value } of queue) {
        if (signal.aborted) return;
        const network = await tmdbFetch(`/network/${value}`, apiKey, { signal }).catch(
          () => null,
        );
        if (network?.logo_path && !signal.aborted) {
          setLogos((previous) => ({ ...previous, [value]: network.logo_path }));
        }
      }
    };
    for (let i = 0; i < 3; i++) fetchLogos();
    return () => controller.abort();
  }, [apiKey, options, valueKey]);

  const visible = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    if (!needle) return options;
    return options.filter((option) =>
      String(option.label).toLowerCase().includes(needle),
    );
  }, [options, filter]);

  const current = model[valueKey];

  return (
    <PopoverShell title={title} kind={kind} onRemove={onRemove} onDone={onDone}>
      <input
        className="db-input"
        value={filter}
        onChange={(event) => setFilter(event.target.value)}
        placeholder={t("discover.builder.filterOptions")}
      />
      <OptionsList>
        <button
          type="button"
          className={`db-option${!current ? " active" : ""}`}
          onClick={() => onChange({ ...model, [valueKey]: "" })}
        >
          <span className="db-option__check">{!current ? "✓" : ""}</span>
          {t("discover.builder.any")}
        </button>
        {visible.map((option) => (
          <button
            type="button"
            key={option.value}
            className={`db-option${current === option.value ? " active" : ""}`}
            onClick={() => onChange({ ...model, [valueKey]: option.value })}
          >
            <span className="db-option__check">
              {current === option.value ? "✓" : ""}
            </span>
            {valueKey === "network" && (
              <span className="db-option__mark db-option__mark--network">
                <ProviderMark
                  kind="network"
                  name={option.label}
                  logo={logos[option.value]}
                />
              </span>
            )}
            <span className="db-option__label" title={option.label}>
              {option.label}
            </span>
          </button>
        ))}
        {visible.length === 0 && (
          <span className="db-empty">{t("discover.builder.noOptions")}</span>
        )}
      </OptionsList>
    </PopoverShell>
  );
}

export const LANGUAGE_CHOICES = LANGUAGE_OPTIONS.map((entry) => ({
  value: entry.value,
  label: entry.label,
}));

export const COUNTRY_CHOICES = ORIGIN_COUNTRIES.map((entry) => ({
  value: entry.value,
  label: entry.label,
}));

export const NETWORK_CHOICES = NETWORK_OPTIONS.map((entry) => ({
  value: String(entry.id),
  label: entry.name,
}));

// ── Votes ────────────────────────────────────────────────────────────────────

const VOTE_STEPS = [50, 100, 300, 500, 1000, 5000, 10000];

export function VotesPopover({ model, onChange, onRemove, onDone }) {
  const { t } = useTranslation();
  return (
    <PopoverShell
      title={t("discover.builder.votes")}
      kind={t("discover.builder.ratings")}
      onRemove={onRemove}
      onDone={onDone}
    >
      <label className="db-field">
        <span>{t("discover.builder.atLeast")}</span>
        <input
          type="number"
          className="db-input"
          min={0}
          step={50}
          value={model.votesMin}
          placeholder="0"
          onChange={(event) =>
            onChange({
              ...model,
              votesMin: event.target.value === "" ? "" : Number(event.target.value),
            })
          }
        />
      </label>
      <div className="db-shortcuts">
        {VOTE_STEPS.map((step) => (
          <button
            type="button"
            key={step}
            className={`db-pill${Number(model.votesMin) === step ? " active" : ""}`}
            onClick={() => onChange({ ...model, votesMin: step })}
          >
            {step.toLocaleString()}+
          </button>
        ))}
      </div>
    </PopoverShell>
  );
}

// ── Watch providers (TMDB) ───────────────────────────────────────────────────

const MONETIZATION = ["", "flatrate", "free", "ads", "rent", "buy"];

export function ProvidersPopover({
  model,
  mediaType,
  apiKey,
  onChange,
  onRemove,
  onDone,
  onProviderNames,
}) {
  const { t } = useTranslation();
  const [providers, setProviders] = useState([]);
  const [filter, setFilter] = useState("");

  useEffect(() => {
    if (!apiKey) return undefined;
    const controller = new AbortController();
    setProviders([]);
    tmdbFetch(
      `/watch/providers/${mediaType}?watch_region=${model.watchRegion}`,
      apiKey,
      { signal: controller.signal },
    )
      .then((data) => {
        if (!controller.signal.aborted)
          setProviders(Array.isArray(data?.results) ? data.results : []);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [apiKey, mediaType, model.watchRegion]);

  // Let the chip show "Netflix" instead of "#8".
  useEffect(() => {
    onProviderNames?.(
      Object.fromEntries(
        providers.map((provider) => [
          String(provider.provider_id),
          provider.provider_name,
        ]),
      ),
    );
  }, [providers, onProviderNames]);

  const visible = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    const list = needle
      ? providers.filter((provider) =>
          String(provider.provider_name).toLowerCase().includes(needle),
        )
      : providers;
    return list.slice(0, 120);
  }, [providers, filter]);

  const toggle = (id) => {
    const value = String(id);
    const next = model.providers.includes(value)
      ? model.providers.filter((entry) => entry !== value)
      : [...model.providers, value];
    onChange({ ...model, providers: next });
  };

  return (
    <PopoverShell
      title={t("discover.builder.whereToWatch")}
      kind={t("discover.builder.availability")}
      onRemove={onRemove}
      onDone={onDone}
    >
      <div className="db-row">
        <select
          className="db-select"
          value={model.watchRegion}
          onChange={(event) =>
            onChange({ ...model, watchRegion: event.target.value, providers: [] })
          }
        >
          {WATCH_REGIONS.map((region) => (
            <option key={region} value={region}>
              {region}
            </option>
          ))}
        </select>
        <div className="db-pills">
          {MONETIZATION.map((mode) => (
            <button
              type="button"
              key={mode || "any"}
              className={`db-pill${model.monetization === mode ? " active" : ""}`}
              onClick={() => onChange({ ...model, monetization: mode })}
            >
              {t(`discover.availability.${mode || "any"}`)}
            </button>
          ))}
        </div>
      </div>
      <input
        className="db-input"
        value={filter}
        onChange={(event) => setFilter(event.target.value)}
        placeholder={t("discover.searchProviders")}
      />
      <OptionsList>
        {visible.map((provider) => {
          const id = String(provider.provider_id);
          const checked = model.providers.includes(id);
          return (
            <CheckOption
              key={id}
              checked={checked}
              onToggle={() => toggle(id)}
              label={provider.provider_name}
            >
              <span className="db-option__mark">
                <ProviderMark
                  kind="provider"
                  name={provider.provider_name}
                  logo={provider.logo_path}
                />
              </span>
            </CheckOption>
          );
        })}
        {visible.length === 0 && (
          <span className="db-empty">{t("discover.noProviders")}</span>
        )}
      </OptionsList>
      <p className="db-hint">{t("discover.tmdbAvailabilityHint")}</p>
    </PopoverShell>
  );
}

// ── Flags ────────────────────────────────────────────────────────────────────

export function FlagPopover({
  title,
  kind,
  label,
  valueKey,
  model,
  onChange,
  onRemove,
  onDone,
}) {
  const { t } = useTranslation();
  return (
    <PopoverShell title={title} kind={kind} onRemove={onRemove} onDone={onDone}>
      <label className="db-check">
        <input
          type="checkbox"
          checked={model[valueKey] === true}
          onChange={(event) => onChange({ ...model, [valueKey]: event.target.checked })}
        />
        {label}
      </label>
    </PopoverShell>
  );
}

export function ReleaseStatusPopover({ model, onChange, onRemove, onDone }) {
  const { t } = useTranslation();
  return (
    <PopoverShell
      title={t("discover.builder.releaseStatus")}
      kind={t("discover.builder.dates")}
      onRemove={onRemove}
      onDone={onDone}
    >
      <label className="db-check">
        <input
          type="checkbox"
          checked={!model.releasedOnly}
          onChange={(event) =>
            onChange({ ...model, releasedOnly: !event.target.checked })
          }
        />
        {t("discover.builder.includeUnreleased")}
      </label>
      <p className="db-hint">{t("discover.builder.releaseStatusHint")}</p>
    </PopoverShell>
  );
}

/**
 * Keyword filter: TMDB keywords are the most precise way to describe a mood
 * ("time loop", "heist") and were missing from the builder.
 */
export function KeywordPopover({ model, onChange, onRemove, onDone, apiKey, kind }) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [names, setNames] = useState({});
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const needle = query.trim();
    if (!needle || !apiKey) {
      setResults([]);
      return undefined;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const data = await tmdbFetch(
          `/search/keyword?query=${encodeURIComponent(needle)}`,
          apiKey,
        );
        if (cancelled) return;
        const rows = (data?.results || []).slice(0, 20);
        setResults(rows);
        setNames((prev) => ({
          ...prev,
          ...Object.fromEntries(rows.map((row) => [String(row.id), row.name])),
        }));
      } catch {
        if (!cancelled) setResults([]);
      }
      if (!cancelled) setLoading(false);
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, apiKey]);

  const include = model.keywordsInclude || [];
  const exclude = model.keywordsExclude || [];

  const toggle = (id, bucket) => {
    const key = String(id);
    const next = { ...model };
    const list = next[bucket] || [];
    next[bucket] = list.includes(key)
      ? list.filter((entry) => entry !== key)
      : [...list, key];
    // A keyword cannot be included and excluded at the same time.
    const other = bucket === "keywordsInclude" ? "keywordsExclude" : "keywordsInclude";
    next[other] = (next[other] || []).filter((entry) => entry !== key);
    onChange(next);
  };

  return (
    <PopoverShell
      title={t("discover.builder.keyword")}
      kind={kind}
      onRemove={onRemove}
      onDone={onDone}
    >
      <input
        className="db-input"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={t("discover.builder.keywordPlaceholder")}
      />
      {loading && <div className="db-hint">{t("discover.loadingMore")}</div>}
      <div className="db-choice-list">
        {results.map((row) => {
          const key = String(row.id);
          const isInclude = include.includes(key);
          const isExclude = exclude.includes(key);
          return (
            <div className="db-choice" key={key}>
              <span className="db-choice__label">{row.name}</span>
              <span className="db-choice__actions">
                <button
                  type="button"
                  className={`db-chip-toggle${isInclude ? " active" : ""}`}
                  onClick={() => toggle(key, "keywordsInclude")}
                >
                  {t("discover.builder.is")}
                </button>
                <button
                  type="button"
                  className={`db-chip-toggle${isExclude ? " active" : ""}`}
                  onClick={() => toggle(key, "keywordsExclude")}
                >
                  {t("discover.builder.isNot")}
                </button>
              </span>
            </div>
          );
        })}
      </div>
      {(include.length > 0 || exclude.length > 0) && (
        <div className="db-hint">
          {[
            ...include.map((id) => `${t("discover.builder.is")} ${names[id] || id}`),
            ...exclude.map((id) => `${t("discover.builder.isNot")} ${names[id] || id}`),
          ].join(" · ")}
        </div>
      )}
    </PopoverShell>
  );
}
