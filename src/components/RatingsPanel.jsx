import { useTranslation } from "react-i18next";
import RatingSourceIcon, { MdblistIcon, ImdbIcon, TmdbIcon } from "./BrandIcons";

// Raw MDBList scales: imdb 0–10, metacritic 0–100, trakt 0–100, tomatoes %,
// audience (popcorn) %, tmdb 0–100, letterboxd 0–5, rogerebert 0–4,
// myanimelist 0–10. `max` is the top of the raw value, `scale` divides it
// before printing (TMDB publishes 0–10 while MDBList stores 0–100), `suffix`
// annotates the denominator of the smaller scales.
const SOURCES = [
  { key: "tomatoes", short: "RT", name: "Rotten Tomatoes", max: 100, unit: "%" },
  { key: "audience", short: "AUDIENCE", name: "Audience", max: 100, unit: "%" },
  { key: "imdb", short: "IMDb", name: "IMDb", max: 10 },
  { key: "metacritic", short: "MC", name: "Metacritic", max: 100 },
  { key: "letterboxd", short: "LB", name: "Letterboxd", max: 5, suffix: "/5" },
  { key: "trakt", short: "TRAKT", name: "Trakt", max: 100 },
  { key: "rogerebert", short: "RE", name: "RogerEbert", max: 4, suffix: "/4" },
  { key: "myanimelist", short: "MAL", name: "MyAnimeList", max: 10 },
  { key: "tmdb", short: "TMDB", name: "TMDB", max: 100, scale: 10 },
];

const formatVotes = (votes) => {
  const n = Number(votes);
  if (!Number.isFinite(n)) return null;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(n);
};

// The value in the source's own scale. The raw value is authoritative; the
// normalised 0–100 score is only a fallback, mapped back onto the raw scale.
const formatValue = (source, rating) => {
  const raw = Number(rating?.value);
  const score = Number(rating?.score);
  const value = Number.isFinite(raw)
    ? raw
    : Number.isFinite(score)
      ? (score / 100) * source.max
      : null;
  if (value == null || !Number.isFinite(value)) return null;
  const clamped = Math.min(Math.max(value, 0), source.max);
  if (source.unit) return `${Math.round(clamped)}${source.unit}`;
  if (source.max === 100 && !source.scale) return String(Math.round(clamped));
  const scaled = source.scale ? clamped / source.scale : clamped;
  const text = scaled.toFixed(1);
  return source.suffix ? `${text}${source.suffix}` : text;
};

/** Source a headline rating would come from, or null when there is none. */
export function primaryRatingSource(ratings) {
  if (Number.isFinite(Number(ratings?.imdb?.value))) return "imdb";
  if (Number.isFinite(Number(ratings?.tmdb?.value))) return "tmdb";
  return null;
}

/** The headline rating: IMDb when MDBList has it, TMDB otherwise. */
export function PrimaryRating({ ratings, fallback = null }) {
  const { t } = useTranslation();
  const source = primaryRatingSource(ratings);
  const value = source ? Number(ratings[source].value) : Number(fallback);
  if (!Number.isFinite(value)) return null;
  const votes = source ? formatVotes(ratings[source].votes) : null;
  const tooltip = [
    source === "imdb" ? "IMDb" : "TMDB",
    votes ? t("ratings.votes", { count: votes }) : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <span className="detail-rating" title={tooltip}>
      {source === "imdb" ? <ImdbIcon height={20} /> : <TmdbIcon height={20} />}
      <span className="detail-rating__value">
        {(source === "tmdb" && value > 10 ? value / 10 : value).toFixed(1)}
      </span>
      <span className="detail-rating__max">/10</span>
      {votes && <span className="detail-rating__votes">{votes}</span>}
    </span>
  );
}

/**
 * Neutral rating chips: source mark, source name in small caps, value in that
 * source's own scale. Full source name and vote count stay in the tooltip.
 */
export function RatingChips({ ratings, exclude = null, limit = null, score = null }) {
  const { t } = useTranslation();
  const chips = [];

  for (const source of SOURCES) {
    if (source.key === exclude) continue;
    const rating = ratings?.[source.key];
    const value = formatValue(source, rating);
    if (!value) continue;
    const votes = formatVotes(rating?.votes);
    chips.push({
      key: source.key,
      mark: source.key,
      label: source.short,
      value,
      tooltip: [source.name, votes ? t("ratings.votes", { count: votes }) : null]
        .filter(Boolean)
        .join(" · "),
    });
  }

  const mdblistScore = Number(score);
  if (exclude !== "mdblist" && Number.isFinite(mdblistScore)) {
    chips.push({
      key: "mdblist",
      mark: "mdblist",
      label: "MDBLIST",
      value: String(Math.round(Math.min(Math.max(mdblistScore, 0), 100))),
      tooltip: "MDBList",
    });
  }

  const shown = limit ? chips.slice(0, limit) : chips;
  if (!shown.length) return null;

  return (
    <div className="rating-chips">
      {shown.map((chip) => (
        <span className="rating-chip" key={chip.key} title={chip.tooltip}>
          {chip.mark === "mdblist" ? (
            <MdblistIcon height={13} />
          ) : (
            <RatingSourceIcon source={chip.mark} height={13} />
          )}
          <span className="rating-chip__label">{chip.label}</span>
          <span className="rating-chip__value">{chip.value}</span>
        </span>
      ))}
    </div>
  );
}

/** The ratings row of a detail page: every source except the headline one. */
export default function RatingsPanel({ ratings, score, loading, exclude = null }) {
  const { t } = useTranslation();
  if (loading && !ratings) {
    return (
      <div className="ratings-strip ratings-strip--loading">{t("ratings.loading")}</div>
    );
  }
  if (!ratings) return null;
  return <RatingChips ratings={ratings} score={score} exclude={exclude} />;
}
