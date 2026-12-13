import { cardGenres } from "../utils/visualControls.mjs";

export default function PosterGenres({ item }) {
  const genres = cardGenres(item);
  if (!genres.length) return null;
  return (
    <span className="poster-genres" title={genres.join(" · ")}>
      {genres.map((genre) => (
        <span key={genre}>{genre}</span>
      ))}
    </span>
  );
}
