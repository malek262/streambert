import { useTranslation } from "react-i18next";
import ProviderMark from "./ProviderMark";
import { useTitleBrands } from "../utils/useBrands";

/**
 * The network that carries a series (Netflix, Apple TV+, tvN…), or the
 * companies that made a title. Every mark opens the titles of that network or
 * company. Renders nothing when TMDB lists none.
 */
export default function BrandRow({ item, onOpenCategory }) {
  const { t } = useTranslation();
  const brands = useTitleBrands(item);
  if (!brands?.logos?.length) return null;

  const mediaType = item?.media_type === "tv" ? "tv" : "movie";
  const open = (logo) => {
    if (logo.id == null) return;
    onOpenCategory?.({
      kind: "discover",
      id: `${brands.kind === "network" ? "network" : "company"}-${logo.id}`,
      mediaType,
      title: logo.name,
      filters:
        brands.kind === "network"
          ? { networks: String(logo.id) }
          : { withCompanies: String(logo.id) },
    });
  };

  return (
    <div className={`provider-row provider-row--${brands.kind}`}>
      <span className="provider-row__label">
        {t(brands.kind === "network" ? "detail.network" : "detail.production")}
      </span>
      {brands.logos.map((logo) => {
        const key = `${logo.id ?? logo.name}:${logo.logo}`;
        return onOpenCategory && logo.id != null ? (
          <button
            key={key}
            type="button"
            className="brand-mark"
            onClick={() => open(logo)}
            aria-label={logo.name}
            title={logo.name}
          >
            <ProviderMark {...logo} />
          </button>
        ) : (
          <span key={key} className="brand-mark brand-mark--static" title={logo.name}>
            <ProviderMark {...logo} />
          </span>
        );
      })}
    </div>
  );
}
