import { useTranslation } from "react-i18next";
import ProviderMark from "./ProviderMark";
import { useProductionCompanies } from "../utils/production";

/**
 * The companies that produced a title, not the channel that broadcasts it and
 * not the services that stream it. Renders nothing when TMDB lists none.
 */
export default function ProductionRow({ item }) {
  const { t } = useTranslation();
  const companies = useProductionCompanies(item);
  if (!companies?.logos?.length) return null;

  return (
    <div className={`provider-row provider-row--${companies.kind}`}>
      <span className="provider-row__label">{t("detail.production")}</span>
      {companies.logos.map((logo) => (
        <ProviderMark key={`${logo.id ?? logo.name}:${logo.logo}`} {...logo} />
      ))}
    </div>
  );
}
