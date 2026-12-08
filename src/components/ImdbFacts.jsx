import { useTranslation } from "react-i18next";
import { useImdbTitle } from "../utils/imdbClient";

const MAX_KEYWORDS = 8;

/**
 * IMDb facts that TMDB does not provide: the Metacritic score, the award
 * nomination count, the certificate and IMDb's own keywords.
 *
 * Renders nothing while loading and nothing when IMDb has no data, so a page
 * never shows an empty block.
 */
export default function ImdbFacts({ type, id, apiKey }) {
  const { t } = useTranslation();
  const { facts, loading } = useImdbTitle(type, id, apiKey);

  if (loading || !facts) return null;

  const keywords = (facts.keywords || []).slice(0, MAX_KEYWORDS);
  const hasAnything =
    facts.metacritic != null ||
    facts.awardNominations != null ||
    facts.certificate ||
    keywords.length > 0;
  if (!hasAnything) return null;

  return (
    <div className="imdb-facts">
      {facts.metacritic != null && (
        <span className="imdb-facts__item">
          <span className="imdb-facts__label">{t("detail.imdb.metacritic")}</span>
          <strong>{facts.metacritic}</strong>
          {facts.metacriticReviews ? (
            <span className="imdb-facts__meta">({facts.metacriticReviews})</span>
          ) : null}
        </span>
      )}
      {facts.awardNominations != null && (
        <span className="imdb-facts__item">
          <span className="imdb-facts__label">{t("detail.imdb.awards")}</span>
          <strong>{facts.awardNominations}</strong>
        </span>
      )}
      {facts.certificate && (
        <span className="imdb-facts__item">
          <span className="imdb-facts__label">{t("detail.imdb.certificate")}</span>
          <strong>{facts.certificate}</strong>
        </span>
      )}
      {facts.productionStatus && facts.productionStatus !== "Released" && (
        <span className="imdb-facts__item">
          <span className="imdb-facts__label">{t("detail.imdb.status")}</span>
          <strong>{facts.productionStatus}</strong>
        </span>
      )}
      {keywords.length > 0 && (
        <div className="imdb-facts__keywords">
          {keywords.map((keyword) => (
            <span key={keyword} className="imdb-facts__keyword">
              {keyword}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
