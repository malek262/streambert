import { useState, useEffect, useRef, useCallback } from "react";
import { tmdbFetch, imgUrl } from "../utils/api";
import { imdbCall, resolveImdbItems } from "../utils/imdbClient";
import { SearchIcon, CloseIcon } from "./Icons";
import { ImdbIcon, TmdbIcon } from "./BrandIcons";
import { storage } from "../utils/storage";
import { useTranslation, Trans } from "react-i18next";
import { filterRowItems } from "../utils/watchedFilter.mjs";
import "../styles/discover.css";

const HISTORY_KEY = "searchHistory";
const MAX_HISTORY = 12;
const PAGE_SIZE = 20;
// Below this many TMDB hits, IMDb's own search is asked as well, so a title
// TMDB ranks poorly (or does not know) can still be found.
const IMDB_REACH_THRESHOLD = 8;
const IMDB_REACH_FIRST = 20;

/** Extra results from IMDb, mapped onto TMDB items so the cards open normally. */
async function fetchImdbReach(query, apiKey) {
  const data = await imdbCall("search", { term: query, first: IMDB_REACH_FIRST });
  if (!data?.items?.length) return [];
  return resolveImdbItems(data.items, apiKey, { limit: IMDB_REACH_FIRST });
}

function loadHistory() {
  return storage.get(HISTORY_KEY) || [];
}

function saveHistory(history) {
  storage.set(HISTORY_KEY, history);
}

/** The rating a result carries, with the source that produced it. */
function ratingOf(item) {
  const imdb = Number(item?._ratings?.imdb?.value ?? item?.imdbRating);
  if (Number.isFinite(imdb) && imdb > 0) return { source: "imdb", value: imdb };
  const tmdb = Number(item?.vote_average);
  if (Number.isFinite(tmdb) && tmdb > 0) return { source: "tmdb", value: tmdb };
  return null;
}

export default function SearchModal({
  apiKey,
  onSelect,
  onSelectPerson,
  onClose,
  offline,
  rowFilterSets,
  hideWatchedMode,
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const term = query.trim();
  const [results, setResults] = useState([]);
  const [people, setPeople] = useState([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [history, setHistory] = useState(loadHistory);
  const inputRef = useRef();

  useEffect(() => {
    const tid = setTimeout(() => inputRef.current?.focus(), 50);
    return () => clearTimeout(tid);
  }, []);

  useEffect(() => {
    setError(null);
    setLoading(Boolean(term) && !offline);
    if (page === 1 || !term || offline) {
      setResults([]);
      setPeople([]);
      setTotalPages(1);
    }
    if (!term || offline) {
      setPage(1);
      return;
    }
    let mounted = true;
    const timer = setTimeout(async () => {
      try {
        const data = await tmdbFetch(
          `/search/multi?query=${encodeURIComponent(term)}&page=${page}`,
          apiKey,
        );
        if (!mounted) return;
        const all = data.results || [];

        // Reach: only on the first page, and only when TMDB came back thin.
        let extra = [];
        if (
          page === 1 &&
          all.filter((item) => item.media_type !== "person").length <
            IMDB_REACH_THRESHOLD
        ) {
          extra = await fetchImdbReach(term, apiKey);
          if (!mounted) return;
        }
        const items = extra.length ? [...all, ...extra] : all;

        setResults((previous) => {
          const merged = page === 1 ? items : [...previous, ...all];
          const seen = new Set();
          return merged.filter((item) => {
            if (item.media_type === "person") return false;
            const key = `${item.media_type}_${item.id}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          });
        });
        setPeople((previous) => {
          const merged =
            page === 1
              ? all.filter((item) => item.media_type === "person")
              : [...previous, ...all.filter((item) => item.media_type === "person")];
          const seen = new Set();
          return merged.filter((item) => {
            if (seen.has(item.id)) return false;
            seen.add(item.id);
            return true;
          });
        });
        setTotalPages(Math.min(data.total_pages || 1, 10));
      } catch (err) {
        if (mounted) setError(err);
      }
      if (mounted) setLoading(false);
    }, 380);
    return () => {
      mounted = false;
      clearTimeout(timer);
    };
  }, [term, apiKey, page, offline]);

  const addToHistory = useCallback((term) => {
    const trimmed = term.trim();
    if (!trimmed) return;
    setHistory((prev) => {
      const next = [trimmed, ...prev.filter((h) => h !== trimmed)].slice(
        0,
        MAX_HISTORY,
      );
      saveHistory(next);
      return next;
    });
  }, []);

  const removeFromHistory = useCallback((e, term) => {
    e.stopPropagation();
    setHistory((prev) => {
      const next = prev.filter((h) => h !== term);
      saveHistory(next);
      return next;
    });
  }, []);

  const clearHistory = useCallback(() => {
    setHistory([]);
    saveHistory([]);
  }, []);

  const rememberQuery = () => {
    const trimmed = query.trim();
    if (!trimmed) return;
    const next = [trimmed, ...history.filter((h) => h !== trimmed)].slice(
      0,
      MAX_HISTORY,
    );
    saveHistory(next);
    setHistory(next);
  };

  const handleSelect = (r) => {
    rememberQuery();
    onSelect(r);
    onClose();
  };

  const handleSelectPerson = (person) => {
    rememberQuery();
    onSelectPerson?.(person);
    onClose();
  };

  const handleHistoryClick = useCallback((term) => {
    setQuery(term);
    setPage(1);
    inputRef.current?.focus();
  }, []);

  const showHistory = !term && history.length > 0;
  // Watched titles are dropped from search results too, so a finished movie
  // does not come back as a "new" result.
  const visibleResults = filterRowItems(results, rowFilterSets, hideWatchedMode);
  const mediaRows = visibleResults.slice(0, page * PAGE_SIZE);
  const personRows = people.slice(0, 8);
  const rowCount = loading ? 0 : mediaRows.length + personRows.length;
  const [active, setActive] = useState(-1);
  const rowRefs = useRef([]);

  useEffect(() => {
    setActive(-1);
  }, [query, rowCount]);

  useEffect(() => {
    if (active < 0) return;
    rowRefs.current[active]?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const openRow = (index) => {
    if (index < mediaRows.length) handleSelect(mediaRows[index]);
    else handleSelectPerson(personRows[index - mediaRows.length]);
  };

  const handleKey = (e) => {
    if (e.key === "Escape") {
      onClose();
      return;
    }
    if (e.key === "ArrowDown" && rowCount > 0) {
      e.preventDefault();
      setActive((current) => (current + 1) % rowCount);
      return;
    }
    if (e.key === "ArrowUp" && rowCount > 0) {
      e.preventDefault();
      setActive((current) => (current <= 0 ? rowCount - 1 : current - 1));
      return;
    }
    if (e.key === "Enter") {
      if (active >= 0 && active < rowCount) {
        e.preventDefault();
        openRow(active);
        return;
      }
      if (query.trim()) addToHistory(query);
    }
  };
  return (
    <div
      className="modal-overlay"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="search-box">
        <div className="search-input-wrap">
          <SearchIcon />
          <input
            ref={inputRef}
            className="search-input"
            placeholder={t("search.placeholder")}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
            onKeyDown={handleKey}
          />
          {query ? (
            <button
              type="button"
              className="search-clear-btn"
              aria-label={t("search.clearQuery")}
              title={t("search.clearQuery")}
              onClick={() => {
                setQuery("");
                setPage(1);
                inputRef.current?.focus();
              }}
            >
              <CloseIcon />
            </button>
          ) : null}
        </div>

        <div className="search-results">
          {offline && (
            <div
              style={{
                padding: "12px 20px",
                background: "rgba(255,165,0,0.1)",
                borderBottom: "1px solid var(--border)",
                fontSize: 13,
                color: "#ff9800",
                display: "flex",
                alignItems: "center",
                gap: 8,
              }}
            >
              🌐 {t("search.offline")}
            </div>
          )}

          {!offline && loading && (
            <div className="loader">
              <div className="spinner" />
            </div>
          )}

          {!loading && error && <div className="search-empty">{t("search.error")}</div>}

          {!loading &&
            !error &&
            term &&
            !offline &&
            visibleResults.length === 0 &&
            people.length === 0 && (
              <div className="search-empty">{t("search.noResults", { query })}</div>
            )}

          {!loading &&
            mediaRows.map((r, index) => {
              const rating = ratingOf(r);
              return (
                <div
                  key={`${r.media_type}_${r.id}`}
                  ref={(node) => {
                    rowRefs.current[index] = node;
                  }}
                  className={`search-result${active === index ? " search-result--active" : ""}`}
                  onClick={() => handleSelect(r)}
                >
                  <img
                    src={
                      r.poster_path
                        ? imgUrl(r.poster_path, "w92")
                        : "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='40' height='58'%3E%3Crect fill='%23222' width='40' height='58'/%3E%3C/svg%3E"
                    }
                    alt=""
                  />
                  <div className="search-result-info">
                    <div className="search-result-title" title={r.title || r.name}>
                      {r.title || r.name}
                    </div>
                    <div className="search-result-meta">
                      <span>
                        {(r.release_date || r.first_air_date || "").slice(0, 4)}
                      </span>
                      <span className="search-result-kind">
                        {r.media_type === "tv" ? t("search.series") : t("search.movie")}
                      </span>
                      {rating && (
                        <span
                          className="search-result-rating"
                          title={t(
                            rating.source === "imdb"
                              ? "mediaCard.imdbRating"
                              : "mediaCard.tmdbRating",
                            { rating: rating.value.toFixed(1) },
                          )}
                        >
                          {rating.source === "imdb" ? (
                            <ImdbIcon height={11} />
                          ) : (
                            <TmdbIcon height={11} />
                          )}
                          {rating.value.toFixed(1)}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}

          {!loading && personRows.length > 0 && (
            <>
              <div className="search-section-label">{t("search.people")}</div>
              {personRows.map((person, index) => {
                const rowIndex = mediaRows.length + index;
                return (
                  <div
                    key={`person_${person.id}`}
                    ref={(node) => {
                      rowRefs.current[rowIndex] = node;
                    }}
                    className={`search-result${active === rowIndex ? " search-result--active" : ""}`}
                    onClick={() => handleSelectPerson(person)}
                  >
                    <img
                      src={
                        person.profile_path
                          ? imgUrl(person.profile_path, "w92")
                          : "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='40' height='58'%3E%3Crect fill='%23222' width='40' height='58'/%3E%3C/svg%3E"
                      }
                      alt=""
                    />
                    <div className="search-result-info">
                      <div className="search-result-title" title={person.name}>
                        {person.name}
                      </div>
                      <div className="search-result-meta">
                        <span>{person.known_for_department || ""}</span>
                        <span className="search-result-kind">{t("search.person")}</span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </>
          )}

          {!loading && term && page < totalPages && (
            <button
              className="btn btn-ghost search-load-more"
              onClick={() => setPage((current) => current + 1)}
            >
              {t("search.loadMore")}
            </button>
          )}

          {showHistory && (
            <div className="search-history">
              <div className="search-history-header">
                <span className="search-history-label">{t("search.recent")}</span>
                <button className="search-history-clear" onClick={clearHistory}>
                  {t("search.clearAll")}
                </button>
              </div>
              {history.map((term) => (
                <div
                  key={term}
                  className="search-history-item"
                  onClick={() => handleHistoryClick(term)}
                >
                  <span className="search-history-icon">
                    <SearchIcon />
                  </span>
                  <span className="search-history-term">{term}</span>
                  <button
                    className="search-history-remove"
                    onClick={(e) => removeFromHistory(e, term)}
                    title={t("search.remove")}
                  >
                    <CloseIcon />
                  </button>
                </div>
              ))}
            </div>
          )}

          {!term && history.length === 0 && (
            <div className="search-hint">
              <Trans i18nKey="search.hint" components={{ kbd: <kbd /> }} />
            </div>
          )}
        </div>

        <div className="search-footer">
          <span className="search-footer__keys">{t("search.keys")}</span>
          {term && !offline && !loading && !error && (
            <span className="search-footer__count">
              {t("search.resultCount", { count: rowCount })}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
