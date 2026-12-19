import { cardGenres } from "../utils/visualControls.mjs";

/**
 * One genre line under the rating chip.
 *
 * Only the first genre is drawn: two tokens on one line truncate into two
 * clipped words joined by a separator, which reads worse than no genre at all.
 * The tooltip keeps the full list.
 */
export default function PosterGenres({ item }) {
  const genres = cardGenres(item);
  if (!genres.length) return null;
  return (
    <span className="poster-genres" title={genres.join(" · ")}>
      {genres[0]}
    </span>
  );
}
