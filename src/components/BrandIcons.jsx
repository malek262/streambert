// ── Rating source marks ───────────────────────────────────────────────────────
// Small inline marks for the rating sources the app shows. They are drawn with
// SVG so they stay crisp on a poster scrim and need no network request.

const SANS =
  "'Arial Black', 'Helvetica Neue', Arial, 'Segoe UI', Roboto, sans-serif";

const Wordmark = ({
  height = 14,
  viewBox = "0 0 40 20",
  width = 40,
  children,
  title,
}) => (
  <svg
    viewBox={viewBox}
    height={height}
    width={(height * width) / 20}
    role="img"
    aria-label={title}
    className="brand-icon"
  >
    {children}
  </svg>
);

export const ImdbIcon = ({ height = 14 }) => (
  <Wordmark height={height} width={44} viewBox="0 0 44 20" title="IMDb">
    <rect width="44" height="20" rx="4" fill="#f5c518" />
    <text
      x="22"
      y="14.6"
      textAnchor="middle"
      fontFamily={SANS}
      fontWeight="900"
      fontSize="12.5"
      letterSpacing="-0.4"
      fill="#111"
    >
      IMDb
    </text>
  </Wordmark>
);

// A round blue badge with a single letter: at 13 px the old yellow-to-blue
// wordmark pill was indistinguishable from the IMDb mark next to it.
export const TmdbIcon = ({ height = 14 }) => (
  <Wordmark height={height} width={20} viewBox="0 0 20 20" title="TMDB">
    <defs>
      <linearGradient id="brand-tmdb" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#01b4e4" />
        <stop offset="1" stopColor="#0d253f" />
      </linearGradient>
    </defs>
    <circle cx="10" cy="10" r="10" fill="url(#brand-tmdb)" />
    <text
      x="10"
      y="14.6"
      textAnchor="middle"
      fontFamily={SANS}
      fontWeight="900"
      fontSize="13"
      fill="#fff"
    >
      T
    </text>
  </Wordmark>
);

export const MdblistIcon = ({ height = 14 }) => (
  <Wordmark height={height} width={44} viewBox="0 0 44 20" title="MDBList">
    <rect width="44" height="20" rx="4" fill="#12b886" />
    <text
      x="22"
      y="14.4"
      textAnchor="middle"
      fontFamily={SANS}
      fontWeight="900"
      fontSize="11.5"
      letterSpacing="-0.3"
      fill="#04231a"
    >
      MDB
    </text>
  </Wordmark>
);

/** Rotten Tomatoes critic score (fresh tomato) / audience score (popcorn). */
export const TomatoesIcon = ({ height = 14 }) => (
  <Wordmark height={height} width={20} viewBox="0 0 20 20" title="Rotten Tomatoes">
    <circle cx="10" cy="11.6" r="7.2" fill="#fa320a" />
    <path
      d="M10 2.2l1.4 2.1 2.5-.6-1.1 2.3 2 1.5-2.5.3-.4 2.4-1.9-1.6-1.9 1.6-.4-2.4-2.5-.3 2-1.5-1.1-2.3 2.5.6z"
      fill="#3fa34d"
    />
  </Wordmark>
);

export const AudienceIcon = ({ height = 14 }) => (
  <Wordmark height={height} width={20} viewBox="0 0 20 20" title="RT Audience">
    <path d="M4.6 8.6h10.8l-1 9.4H5.6z" fill="#fff" />
    <path
      d="M4.6 8.6h2.4l.5 9.4H5.6zM8.8 8.6h2.4v9.4H8.8zM13 8.6h2.4l-1 9.4h-2.2z"
      fill="#e53935"
    />
    <circle cx="7" cy="6.8" r="2.1" fill="#ffd54f" />
    <circle cx="10" cy="5.4" r="2.3" fill="#ffe082" />
    <circle cx="13" cy="6.8" r="2.1" fill="#ffd54f" />
  </Wordmark>
);

export const MetacriticIcon = ({ height = 14 }) => (
  <Wordmark height={height} width={20} viewBox="0 0 20 20" title="Metacritic">
    <circle cx="10" cy="10" r="9" fill="#66cc33" />
    <text
      x="10"
      y="14"
      textAnchor="middle"
      fontFamily={SANS}
      fontWeight="900"
      fontSize="11"
      fill="#fff"
    >
      M
    </text>
  </Wordmark>
);

export const LetterboxdIcon = ({ height = 14 }) => (
  <Wordmark height={height} width={34} viewBox="0 0 34 20" title="Letterboxd">
    <circle cx="7" cy="10" r="6" fill="#ff8000" />
    <circle cx="17" cy="10" r="6" fill="#00e054" />
    <circle cx="27" cy="10" r="6" fill="#40bcf4" />
  </Wordmark>
);

export const TraktIcon = ({ height = 14 }) => (
  <Wordmark height={height} width={20} viewBox="0 0 20 20" title="Trakt">
    <rect width="20" height="20" rx="4" fill="#ed1c24" />
    <text
      x="10"
      y="14.4"
      textAnchor="middle"
      fontFamily={SANS}
      fontWeight="900"
      fontSize="12"
      fill="#fff"
    >
      T
    </text>
  </Wordmark>
);

export const RogerEbertIcon = ({ height = 14 }) => (
  <Wordmark height={height} width={28} viewBox="0 0 28 20" title="RogerEbert">
    <rect width="28" height="20" rx="4" fill="#1e6fd9" />
    <text
      x="14"
      y="14.4"
      textAnchor="middle"
      fontFamily={SANS}
      fontWeight="900"
      fontSize="11.5"
      fill="#ffd54f"
    >
      RE
    </text>
  </Wordmark>
);

export const MyAnimeListIcon = ({ height = 14 }) => (
  <Wordmark height={height} width={38} viewBox="0 0 38 20" title="MyAnimeList">
    <rect width="38" height="20" rx="4" fill="#2e51a2" />
    <text
      x="19"
      y="14.2"
      textAnchor="middle"
      fontFamily={SANS}
      fontWeight="900"
      fontSize="11"
      letterSpacing="-0.2"
      fill="#fff"
    >
      MAL
    </text>
  </Wordmark>
);

const BY_SOURCE = {
  imdb: ImdbIcon,
  tmdb: TmdbIcon,
  mdblist: MdblistIcon,
  tomatoes: TomatoesIcon,
  audience: AudienceIcon,
  metacritic: MetacriticIcon,
  letterboxd: LetterboxdIcon,
  trakt: TraktIcon,
  rogerebert: RogerEbertIcon,
  mal: MyAnimeListIcon,
  myanimelist: MyAnimeListIcon,
};

/** Mark for a rating source key, or null when the source has none. */
export default function RatingSourceIcon({ source, height = 14 }) {
  const Icon = BY_SOURCE[source];
  return Icon ? <Icon height={height} /> : null;
}
