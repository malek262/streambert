import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  fetchExternalLists,
  fetchMyLists,
  fetchTopLists,
  getMdblistKey,
  parseListReference,
  searchLists,
} from "../../utils/mdblist";
import { parseImdbListReference } from "../../utils/imdbRef.mjs";

const TABS = [
  { id: "myLists", labelKey: "settings.homeLayout.addTabMyLists", needsKey: true },
  { id: "top", labelKey: "settings.homeLayout.addTabTop", needsKey: true },
  { id: "search", labelKey: "settings.homeLayout.addTabSearch", needsKey: true },
  { id: "url", labelKey: "settings.homeLayout.addTabUrl", needsKey: false },
  { id: "external", labelKey: "settings.homeLayout.addTabExternal", needsKey: true },
  { id: "imdb", labelKey: "settings.homeLayout.addTabImdb", needsKey: false },
];

const mediaTypeOf = (mediatype) =>
  mediatype === "show" ? "tv" : mediatype === "movie" ? "movie" : "mixed";

function rowFromList(list) {
  const base = {
    kind: "mdblist",
    label: list.name,
    mediaType: mediaTypeOf(list.mediatype),
    limit: 60,
  };
  if (list.id) {
    return {
      ...base,
      id: `custom:list-${list.id}${list.external ? "-ext" : ""}`,
      list: { listId: list.id, external: Boolean(list.external) },
    };
  }
  return {
    ...base,
    id: `custom:${list.username}/${list.slug}`,
    list: { username: list.username, slug: list.slug },
  };
}

/** Modal for adding an MDBList row to the Home page. */
export default function AddRowModal({ onAdd, onClose }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState("myLists");
  const [hasKey, setHasKey] = useState(false);
  const [lists, setLists] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [search, setSearch] = useState("");
  const [url, setUrl] = useState("");
  const [imdbInput, setImdbInput] = useState("");
  const [imdbType, setImdbType] = useState("mixed");

  useEffect(() => {
    getMdblistKey().then((key) => {
      setHasKey(Boolean(key));
      if (!key) setTab("url");
    });
  }, []);

  useEffect(() => {
    if (tab === "url" || tab === "imdb") return undefined;
    let cancelled = false;
    setLoading(true);
    setError(null);
    const load =
      tab === "myLists"
        ? fetchMyLists()
        : tab === "top"
          ? fetchTopLists()
          : tab === "external"
            ? fetchExternalLists()
            : searchLists(search);
    load
      .then((result) => {
        if (cancelled) return;
        setLists(result.lists || []);
        if (!result.ok) setError(result.error || t("settings.homeLayout.noLists"));
        setLoading(false);
      })
      .catch(() => {
        if (!cancelled) {
          setLists([]);
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const runSearch = () => {
    if (!search.trim()) return;
    setLoading(true);
    setError(null);
    searchLists(search.trim()).then((result) => {
      setLists(result.lists || []);
      if (!result.ok) setError(result.error || t("settings.homeLayout.noLists"));
      setLoading(false);
    });
  };

  const addFromUrl = () => {
    const parsed = parseListReference(url);
    if (!parsed) {
      setError(t("settings.homeLayout.urlHint"));
      return;
    }
    const label = parsed.listId
      ? `MDBList #${parsed.listId}`
      : `${parsed.username}/${parsed.slug}`;
    onAdd({
      id: parsed.listId
        ? `custom:list-${parsed.listId}`
        : `custom:${parsed.username}/${parsed.slug}`,
      kind: "mdblist",
      label,
      mediaType: "mixed",
      limit: 60,
      list: parsed,
    });
  };

  // A pasted IMDb list URL becomes a list row; anything else is treated as an
  // IMDb title search, so the same box covers both.
  const addFromImdb = () => {
    const value = imdbInput.trim();
    if (!value) return;
    const parsed = parseImdbListReference(value);
    if (parsed) {
      onAdd({
        id: `custom:imdb-${parsed.listId}`,
        kind: "imdblist",
        listId: parsed.listId,
        mediaType: imdbType,
        limit: 60,
      });
      return;
    }
    if (value.length < 2) {
      setError(t("settings.homeLayout.imdbHint"));
      return;
    }
    onAdd({
      id: `custom:imdb-search-${value.toLowerCase()}`,
      kind: "imdbsearch",
      term: value,
      mediaType: imdbType,
      limit: 60,
    });
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        onClick={(event) => event.stopPropagation()}
        style={{
          width: "min(640px, 92vw)",
          maxHeight: "80vh",
          display: "flex",
          flexDirection: "column",
          background: "var(--surface)",
          border: "1px solid var(--border)",
          borderRadius: 12,
          overflow: "hidden",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "14px 18px",
            borderBottom: "1px solid var(--border)",
          }}
        >
          <div style={{ fontWeight: 700, fontSize: 15 }}>
            {t("settings.homeLayout.addDialogTitle")}
          </div>
          <button className="btn btn-ghost" onClick={onClose}>
            ×
          </button>
        </div>

        <div style={{ display: "flex", gap: 6, padding: "10px 14px", flexWrap: "wrap" }}>
          {TABS.map((entry) => {
            const disabled = entry.needsKey && !hasKey;
            return (
              <button
                key={entry.id}
                type="button"
                disabled={disabled}
                onClick={() => setTab(entry.id)}
                style={{
                  background: tab === entry.id ? "var(--red)" : "var(--surface2)",
                  border: "1px solid var(--border)",
                  borderRadius: 8,
                  color: tab === entry.id ? "#fff" : "var(--text2)",
                  opacity: disabled ? 0.45 : 1,
                  padding: "6px 12px",
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: disabled ? "not-allowed" : "pointer",
                }}
              >
                {t(entry.labelKey)}
              </button>
            );
          })}
        </div>

        <div style={{ padding: "0 14px 14px", overflowY: "auto", flex: 1 }}>
          {tab === "search" && (
            <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
              <input
                className="apikey-input"
                style={{ flex: 1 }}
                value={search}
                placeholder={t("settings.homeLayout.searchPlaceholder")}
                onChange={(event) => setSearch(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") runSearch();
                }}
              />
              <button className="btn btn-primary" onClick={runSearch}>
                {t("discover.builder.search")}
              </button>
            </div>
          )}

          {tab === "url" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <input
                className="apikey-input"
                value={url}
                placeholder={t("settings.homeLayout.urlPlaceholder")}
                onChange={(event) => setUrl(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") addFromUrl();
                }}
              />
              <div style={{ fontSize: 12, color: "var(--text3)", lineHeight: 1.6 }}>
                {t("settings.homeLayout.urlHint")}
              </div>
              <button
                className="btn btn-primary"
                style={{ alignSelf: "flex-start" }}
                onClick={addFromUrl}
                disabled={!url.trim()}
              >
                {t("settings.homeLayout.addButton")}
              </button>
            </div>
          )}

          {tab === "imdb" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <input
                className="apikey-input"
                value={imdbInput}
                placeholder={t("settings.homeLayout.imdbPlaceholder")}
                onChange={(event) => setImdbInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") addFromImdb();
                }}
              />
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {["mixed", "movie", "tv"].map((value) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setImdbType(value)}
                    style={{
                      background: imdbType === value ? "var(--red)" : "var(--surface2)",
                      border: "1px solid var(--border)",
                      borderRadius: 8,
                      color: imdbType === value ? "#fff" : "var(--text2)",
                      padding: "5px 10px",
                      fontSize: 12,
                      fontWeight: 600,
                      cursor: "pointer",
                    }}
                  >
                    {t(`settings.homeLayout.imdbType.${value}`)}
                  </button>
                ))}
              </div>
              <div style={{ fontSize: 12, color: "var(--text3)", lineHeight: 1.6 }}>
                {t("settings.homeLayout.imdbHint")}
              </div>
              <button
                className="btn btn-primary"
                style={{ alignSelf: "flex-start" }}
                onClick={addFromImdb}
                disabled={!imdbInput.trim()}
              >
                {t("settings.homeLayout.addButton")}
              </button>
            </div>
          )}

          {tab !== "url" && tab !== "imdb" && (
            <>
              {!hasKey && (
                <div style={{ fontSize: 13, color: "var(--text3)", padding: "8px 0" }}>
                  {t("settings.homeLayout.needsKey")}
                </div>
              )}
              {loading && (
                <div style={{ fontSize: 13, color: "var(--text3)", padding: "8px 0" }}>
                  …
                </div>
              )}
              {error && !loading && (
                <div style={{ fontSize: 13, color: "#ff6b6b", padding: "8px 0" }}>
                  {error}
                </div>
              )}
              {!loading &&
                lists.map((list) => (
                  <div
                    key={`${list.id ?? `${list.username}/${list.slug}`}`}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 12,
                      padding: "10px 4px",
                      borderBottom: "1px solid var(--border)",
                    }}
                  >
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div
                        style={{
                          fontSize: 14,
                          fontWeight: 600,
                          color: "var(--text)",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {list.name}
                      </div>
                      <div style={{ fontSize: 12, color: "var(--text3)" }}>
                        {list.username ? `${list.username} · ` : ""}
                        {t("settings.homeLayout.itemsCount", { count: list.items })}
                        {list.mediatype ? ` · ${list.mediatype}` : ""}
                        {list.dynamic ? " · dynamic" : ""}
                      </div>
                    </div>
                    <button
                      className="btn btn-secondary"
                      onClick={() => onAdd(rowFromList(list))}
                    >
                      {t("settings.homeLayout.addButton")}
                    </button>
                  </div>
                ))}
              {!loading && !lists.length && !error && (
                <div style={{ fontSize: 13, color: "var(--text3)", padding: "8px 0" }}>
                  {t("settings.homeLayout.noLists")}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
