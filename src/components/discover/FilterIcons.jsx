// One outline set for the filter chips: a 24px grid, a 1.8 stroke and round
// joins. Text glyphs, filled marks and heavier strokes made the row look as if
// it came from several icon packages.

const Svg = ({ className, children }) => (
  <svg
    className={className}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {children}
  </svg>
);

const ICONS = {
  genre: (
    <Svg className="db-chip__icon">
      <circle cx="7.5" cy="7.5" r="3.5" />
      <path d="M16.5 4l4.5 8h-9z" />
      <rect x="4" y="13.5" width="7.5" height="7" rx="1.5" />
    </Svg>
  ),
  keyword: (
    <Svg className="db-chip__icon">
      <path d="M4.5 9h15M4.5 15h15M10 4L8 20M17 4l-2 16" />
    </Svg>
  ),
  releaseDate: (
    <Svg className="db-chip__icon">
      <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
      <path d="M3.5 10h17M8.5 3v4M15.5 3v4" />
    </Svg>
  ),
  rating: (
    <Svg className="db-chip__icon">
      <path d="M12 3.6l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 17l-5.2 2.8 1-5.9L3.5 9.8l5.9-.8z" />
    </Svg>
  ),
  score: (
    <Svg className="db-chip__icon">
      <path d="M3.5 17.5a8.5 8.5 0 1117 0" />
      <path d="M12 17.5l4-5" />
    </Svg>
  ),
  votes: (
    <Svg className="db-chip__icon">
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3 20c.6-3.4 3-5.5 6-5.5s5.4 2.1 6 5.5" />
      <path d="M15.5 5.2a3.2 3.2 0 010 5.6M21 20c-.4-2.2-1.7-3.9-3.6-4.8" />
    </Svg>
  ),
  language: (
    <Svg className="db-chip__icon">
      <circle cx="12" cy="12" r="8.5" />
      <path d="M3.5 12h17" />
      <path d="M12 3.5c2.4 2.4 3.6 5.2 3.6 8.5s-1.2 6.1-3.6 8.5c-2.4-2.4-3.6-5.2-3.6-8.5S9.6 5.9 12 3.5z" />
    </Svg>
  ),
  country: (
    <Svg className="db-chip__icon">
      <path d="M6 21V4" />
      <path d="M6 5h11l-2 3.5 2 3.5H6" />
    </Svg>
  ),
  runtime: (
    <Svg className="db-chip__icon">
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7v5.2l3.4 2" />
    </Svg>
  ),
  providers: (
    <Svg className="db-chip__icon">
      <rect x="2.5" y="4.5" width="19" height="13" rx="2.5" />
      <path d="M10 8.5l4.5 2.5-4.5 2.5z" />
      <path d="M8 20.5h8" />
    </Svg>
  ),
  network: (
    <Svg className="db-chip__icon">
      <circle cx="12" cy="12" r="2" />
      <path d="M12 14v7" />
      <path d="M7.8 8.2a6 6 0 000 7.6M16.2 8.2a6 6 0 010 7.6" />
      <path d="M4.9 5.3a10 10 0 000 13.4M19.1 5.3a10 10 0 010 13.4" />
    </Svg>
  ),
  adult: (
    <Svg className="db-chip__icon">
      <rect x="2.5" y="5.5" width="19" height="13" rx="3" />
      <path d="M7.5 10v4" />
      <path d="M13.3 10.6a1.8 1.8 0 10-3.6 0c0 1.5 3.6 1.6 3.6 3.2a1.8 1.8 0 11-3.6 0" />
      <path d="M16.5 12h3.5M18.25 10.25v3.5" />
    </Svg>
  ),
  releaseStatus: (
    <Svg className="db-chip__icon">
      <path d="M12 8v4l3 3" />
      <path d="M3.05 11a9 9 0 1 1 .5 4" />
      <path d="M3 3v5h5" />
    </Svg>
  ),
};

/** The mark of one filter key, or nothing for a key the set does not cover. */
export default function FilterIcon({ filter }) {
  return ICONS[filter] || null;
}

/** Opens a chip that has no value yet. Drawn, never a font glyph. */
export const CaretIcon = () => (
  <Svg className="db-chip__caret">
    <path d="M6 9l6 6 6-6" />
  </Svg>
);
