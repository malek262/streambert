import { useTranslation } from "react-i18next";
import { useImdbTitle } from "../utils/imdbClient";

/**
 * IMDb facts that TMDB does not provide: the Metacritic score, the award
 * nomination count, the certificate and the production status.
 *
 * Renders nothing while loading and nothing when IMDb has no data, so a page
 * never shows an empty block.
 */
export default function ImdbFacts({ type, id, apiKey, ratings = null, certificate }) {
  const { t } = useTranslation();
  const { facts, loading } = useImdbTitle(type, id, apiKey);

  if (loading || !facts) return null;

  // The ratings strip already carries Metacritic from MDBList; showing the
  // IMDb score next to it would print the same number twice.
  const stripHasMetacritic =
    Number(ratings?.metacritic?.value) > 0 || Number(ratings?.metacritic?.score) > 0;
  const metacritic = stripHasMetacritic ? null : facts.metacritic;
  const metacriticReviews = stripHasMetacritic ? null : facts.metacriticReviews;

  const showCertificate = facts.certificate && facts.certificate !== certificate;
  const hasAnything =
    metacritic != null ||
    facts.awardNominations > 0 ||
    showCertificate ||
    (facts.productionStatus && facts.productionStatus !== "Released");
  if (!hasAnything) return null;

  return (
    <div className="imdb-facts">
      {metacritic != null && (
        <span className="imdb-facts__item">
          <span className="imdb-facts__label">{t("detail.imdb.metacritic")}</span>
          <strong>{metacritic}</strong>
          {metacriticReviews ? (
            <span className="imdb-facts__meta">({metacriticReviews})</span>
          ) : null}
        </span>
      )}
      {facts.awardNominations > 0 && (
        <span className="imdb-facts__item">
          <span className="imdb-facts__label">{t("detail.imdb.awards")}</span>
          <strong>{facts.awardNominations}</strong>
        </span>
      )}
      {showCertificate && (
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
    </div>
  );
}
