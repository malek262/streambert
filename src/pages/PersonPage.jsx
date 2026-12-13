import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { tmdbFetch, imgUrl } from "../utils/api";
import MediaCard from "../components/MediaCard";
import { BackIcon } from "../components/Icons";
import { filterRowItems } from "../utils/watchedFilter.mjs";

const MAX_KNOWN_FOR = 12;

/**
 * Person page: biography plus everything the person is credited for.
 * Credits were already fetched on detail pages, but there was no way to go
 * from a cast member to their filmography.
 */
export default function PersonPage({
  person,
  apiKey,
  onSelect,
  onBack,
  watched,
  onMarkWatched,
  onMarkUnwatched,
  rowFilterSets,
  hideWatchedMode,
}) {
  const { t } = useTranslation();
  const [details, setDetails] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!person?.id || !apiKey) return undefined;
    let cancelled = false;
    setLoading(true);
    setError(null);
    tmdbFetch(
      `/person/${person.id}?append_to_response=movie_credits,tv_credits`,
      apiKey,
    )
      .then((data) => {
        if (cancelled) return;
        setDetails(data);
      })
      .catch((err) => {
        if (!cancelled) setError(err);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [person?.id, apiKey]);

  const credits = useMemo(() => {
    const movies = (details?.movie_credits?.cast || []).map((item) => ({
      ...item,
      media_type: "movie",
    }));
    const shows = (details?.tv_credits?.cast || []).map((item) => ({
      ...item,
      media_type: "tv",
    }));
    const merged = [...movies, ...shows];
    const seen = new Set();
    return merged
      .filter((item) => {
        const key = `${item.media_type}_${item.id}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
  }, [details]);

  const knownFor = useMemo(
    () =>
      filterRowItems(credits.slice(0, MAX_KNOWN_FOR), rowFilterSets, hideWatchedMode),
    [credits, rowFilterSets, hideWatchedMode],
  );

  const profile = details?.profile_path || person?.profile_path || null;
  const name = details?.name || person?.name || t("person.title");

  return (
    <div className="fade-in person-page">
      <div className="person-header">
        {profile && (
          <img
            className="person-photo"
            src={imgUrl(profile, "w342")}
            alt=""
            loading="lazy"
          />
        )}
        <div className="person-info">
          <h1 className="detail-title">{name}</h1>
          <div className="detail-meta">
            {details?.birthday && (
              <span>
                {t("person.born")} {details.birthday}
              </span>
            )}
            {details?.deathday && (
              <span>
                {t("person.died")} {details.deathday}
              </span>
            )}
            {details?.place_of_birth && <span>{details.place_of_birth}</span>}
            {details?.known_for_department && <span>{details.known_for_department}</span>}
          </div>
          <div className="detail-actions">
            <button className="btn btn-secondary" onClick={onBack}>
              <BackIcon /> {t("common.back")}
            </button>
          </div>
          <p className="person-bio">
            {details?.biography || t("person.noBiography")}
          </p>
        </div>
      </div>

      {loading && (
        <div className="loader">
          <div className="spinner" />
        </div>
      )}

      {error && !loading && <div className="row-error">{t("person.error")}</div>}

      {!loading && knownFor.length > 0 && (
        <div className="section">
          <div className="section-title">{t("person.knownFor")}</div>
          <div className="library-grid">
            {knownFor.map((item) => (
              <MediaCard
                key={`${item.media_type}_${item.id}`}
                item={item}
                watched={watched}
                onMarkWatched={onMarkWatched}
                onMarkUnwatched={onMarkUnwatched}
                onClick={() => onSelect(item)}
                meta={[
                  (item.release_date || item.first_air_date || "").slice(0, 4),
                  item.character || null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              />
            ))}
          </div>
        </div>
      )}

      {!loading && credits.length > knownFor.length && (
        <div className="section">
          <div className="section-title">{t("person.credits")}</div>
          <div className="library-grid">
            {credits.slice(MAX_KNOWN_FOR, MAX_KNOWN_FOR + 48).map((item) => (
              <MediaCard
                key={`${item.media_type}_${item.id}`}
                item={item}
                watched={watched}
                onMarkWatched={onMarkWatched}
                onMarkUnwatched={onMarkUnwatched}
                onClick={() => onSelect(item)}
                meta={[
                  (item.release_date || item.first_air_date || "").slice(0, 4),
                  item.character || null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
