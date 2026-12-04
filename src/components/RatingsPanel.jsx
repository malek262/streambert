import { useTranslation } from "react-i18next";
import StarRating from "./StarRating";

// Only sources that actually carry a value are rendered; MDBList returns a row
// per source even when it has nothing for a title.
const SOURCES = [
  { key: "imdb", label: "IMDb", max: 10, stars: true, tone: "imdb" },
  { key: "tomatoes", label: "Rotten Tomatoes", max: 100, suffix: "%", tone: "tomatoes" },
  { key: "audience", label: "RT Audience", max: 100, suffix: "%", tone: "audience" },
  { key: "metacritic", label: "Metacritic", max: 100, tone: "metacritic" },
  { key: "letterboxd", label: "Letterboxd", max: 10, stars: true, tone: "letterboxd" },
  { key: "trakt", label: "Trakt", max: 100, tone: "trakt" },
  { key: "rogerebert", label: "RogerEbert", max: 4, stars: true, tone: "rogerebert" },
  { key: "myanimelist", label: "MyAnimeList", max: 10, tone: "mal" },
  { key: "tmdb", label: "TMDB", max: 100, tone: "tmdb" },
];

const formatVotes = (votes) => {
  const number = Number(votes);
  if (!Number.isFinite(number) || number <= 0) return null;
  if (number >= 1_000_000) return `${(number / 1_000_000).toFixed(1)}M`;
  if (number >= 1_000) return `${(number / 1_000).toFixed(number >= 10_000 ? 0 : 1)}K`;
  return String(number);
};

const formatValue = (value, max, suffix) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  const text = max === 10 || max === 4 ? number.toFixed(1) : String(Math.round(number));
  return `${text}${suffix || ""}`;
};

/**
 * Rating breakdown for a title: IMDb (with stars and vote count) first, then
 * every other source that has a value for this title.
 */
export default function RatingsPanel({ ratings, score, loading = false }) {
  const { t } = useTranslation();

  const tiles = SOURCES.map((source) => {
    const entry = ratings?.[source.key];
    if (!entry) return null;
    const value = Number(entry.value);
    const fallback = Number(entry.score);
    const shown = Number.isFinite(value) && value > 0 ? value : null;
    const scoreValue = Number.isFinite(fallback) && fallback > 0 ? fallback : null;
    if (shown == null && scoreValue == null) return null;
    // Some sources only expose the normalised 0-100 score.
    const display =
      shown != null
        ? formatValue(shown, source.max, source.suffix)
        : formatValue(scoreValue, 100, source.suffix === "%" ? "%" : "");
    const starValue =
      source.stars && shown != null ? shown : null;
    return {
      ...source,
      display,
      starValue,
      votes: formatVotes(entry.votes),
    };
  }).filter(Boolean);

  const mdblistScore = Number(score);
  if (Number.isFinite(mdblistScore) && mdblistScore > 0) {
    tiles.push({
      key: "mdblist",
      label: "MDBList",
      max: 100,
      tone: "mdblist",
      display: String(Math.round(mdblistScore)),
      starValue: null,
      votes: null,
    });
  }

  if (!tiles.length) {
    if (loading) {
      return (
        <div className="ratings-panel ratings-panel--loading">
          <span className="ratings-panel__hint">{t("ratings.loading")}</span>
        </div>
      );
    }
    return null;
  }

  return (
    <div className="ratings-panel">
      {tiles.map((tile) => (
        <div className={`rating-tile rating-tile--${tile.tone}`} key={tile.key}>
          <div className="rating-tile__source">{tile.label}</div>
          <div className="rating-tile__value">
            {tile.starValue != null ? (
              <StarRating value={tile.starValue} max={tile.max} size={12} showValue={false} />
            ) : null}
            <span>{tile.display}</span>
          </div>
          {tile.votes && (
            <div className="rating-tile__votes">
              {t("ratings.votes", { count: tile.votes })}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
