import { useTranslation } from "react-i18next";
import MediaCard from "./MediaCard";
import Rail from "./Rail";
import { useSimilar } from "../utils/useSimilar";
import { useRatings, getRatingForItem } from "../utils/useRatings";
import { useMdblistRatings } from "../utils/mdblist";
import { isRestricted } from "../utils/ageRating";

/** "More like this": recommendations for the title on screen. */
export default function SimilarSection({
  type,
  id,
  apiKey,
  item = null,
  onSelect,
  watched,
  onMarkWatched,
  onMarkUnwatched,
}) {
  const { t } = useTranslation();
  const { items, loading } = useSimilar(type, id, apiKey, { item });
  const { ratingsMap, ageLimitSetting } = useRatings(items, apiKey);
  const { ratings } = useMdblistRatings(items);

  if (!loading && !items.length) return null;

  return (
    <section className="section">
      <div className="section-title">{t("detail.moreLikeThis")}</div>
      {loading && !items.length ? (
        <div className="rail">
          <div className="rail-track">
            {Array.from({ length: 6 }, (_, index) => (
              <div className="shelf-skeleton" key={index} />
            ))}
          </div>
        </div>
      ) : (
        <Rail label={t("detail.moreLikeThis")}>
          {items.map((item) => {
            const key = `${item.media_type === "tv" ? "tv" : "movie"}_${item.id}`;
            const rating = getRatingForItem(item, ratingsMap);
            return (
              <MediaCard
                key={key}
                item={item}
                onClick={() => onSelect(item)}
                watched={watched}
                onMarkWatched={onMarkWatched}
                onMarkUnwatched={onMarkUnwatched}
                ageRating={rating.cert}
                restricted={isRestricted(rating.minAge, ageLimitSetting)}
                imdbRating={ratings[key]?.imdb?.value ?? null}
              />
            );
          })}
        </Rail>
      )}
    </section>
  );
}
