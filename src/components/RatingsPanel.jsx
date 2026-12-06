import { useTranslation } from "react-i18next";
import RatingSourceIcon, { ImdbIcon, TmdbIcon } from "./BrandIcons";

// Only sources that actually carry a value are rendered; MDBList returns a row
// per source even when it has nothing for a title.
const SOURCES = [
  { key: "imdb", label: "IMDb", max: 10, suffix: "", tone: "imdb" },
  { key: "tomatoes", label: "Rotten Tomatoes", max: 100, suffix: "%", tone: "tomatoes" },
  { key: "audience", label: "RT Audience", max: 100, suffix: "%", tone: "audience" },
  { key: "metacritic", label: "Metacritic", max: 100, suffix: "", tone: "metacritic" },
  { key: "letterboxd", label: "Letterboxd", max: 10, suffix: "", tone: "letterboxd" },
  { key: "trakt", label: "Trakt", max: 100, suffix: "", tone: "trakt" },
  { key: "rogerebert", label: "RogerEbert", max: 4, suffix: "", tone: "rogerebert" },
  { key: "myanimelist", label: "MyAnimeList", max: 10, suffix: "", tone: "mal" },
  { key: "tmdb", label: "TMDB", max: 100, suffix: "", tone: "tmdb" },
];

const MAX_CHIPS = 4;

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

/** The source shown as the headline rating, or null when nothing is known. */
export function primaryRatingSource(ratings) {
  const imdb = Number(ratings?.imdb?.value);
  return Number.isFinite(imdb) && imdb > 0 ? "imdb" : null;
}

/**
 * Headline rating: IMDb with its vote count when MDBList has it, otherwise the
 * fallback the page already computed (TMDB / AniList). Exactly one rating is
 * shown here, so the breakdown below never repeats it.
 */
export function PrimaryRating({ ratings, fallback = null, fallbackLabel = "TMDB" }) {
  const { t } = useTranslation();
  const imdb = Number(ratings?.imdb?.value);
  if (Number.isFinite(imdb) && imdb > 0) {
    const votes = formatVotes(ratings?.imdb?.votes);
    return (
      <span className="detail-rating detail-rating--imdb" title={t("ratings.imdb")}>
        <ImdbIcon height={18} />
        <span className="detail-rating__value">{imdb.toFixed(1)}</span>
        <span className="detail-rating__max">/10</span>
        {votes && <span className="detail-rating__votes">{votes}</span>}
      </span>
    );
  }
  if (!fallback) return null;
  return (
    <span className="detail-rating" title={fallbackLabel}>
      <TmdbIcon height={18} />
      <span className="detail-rating__value">{fallback}</span>
      <span className="detail-rating__max">/10</span>
    </span>
  );
}

/**
 * Every other rating source for a title, as a compact strip: source mark and
 * value, no boxes. `exclude` drops the source already shown as the headline.
 */
export default function RatingsPanel({ ratings, score, loading = false, exclude = null }) {
  const { t } = useTranslation();

  const tiles = SOURCES.map((source) => {
    if (exclude && source.key === exclude) return null;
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
    return {
      ...source,
      display,
      votes: formatVotes(entry.votes),
    };
  }).filter(Boolean);

  const mdblistScore = Number(score);
  if (Number.isFinite(mdblistScore) && mdblistScore > 0 && exclude !== "mdblist") {
    tiles.push({
      key: "mdblist",
      label: "MDBList",
      tone: "mdblist",
      display: String(Math.round(mdblistScore)),
      votes: null,
    });
  }

  if (!tiles.length) {
    if (loading) {
      return (
        <div className="ratings-strip ratings-strip--loading">
          <span className="ratings-strip__hint">{t("ratings.loading")}</span>
        </div>
      );
    }
    return null;
  }

  // The strip is a footnote, not a scoreboard: the first four sources carry
  // their mark, the rest collapse into a count.
  const shown = tiles.slice(0, MAX_CHIPS);
  const hidden = tiles.length - shown.length;

  return (
    <div className="ratings-strip">
      {shown.map((tile) => (
        <div
          className={`rating-chip rating-chip--${tile.tone}`}
          key={tile.key}
          title={tile.votes ? `${tile.label} · ${t("ratings.votesShort", { count: tile.votes })}` : tile.label}
          aria-label={tile.label}
        >
          <RatingSourceIcon source={tile.tone} height={15} />
          <span className="rating-chip__value">{tile.display}</span>
        </div>
      ))}
      {hidden > 0 && (
        <span
          className="rating-chip rating-chip--more"
          title={tiles
            .slice(MAX_CHIPS)
            .map((tile) => `${tile.label} ${tile.display}`)
            .join(" · ")}
        >
          +{hidden}
        </span>
      )}
    </div>
  );
}
