import { useTranslation } from "react-i18next";
import { imgUrl } from "../utils/api";
import { useItemProviders } from "../utils/providers";

/**
 * Where a title can be watched: the network of a series, or the streaming
 * providers of a film. Renders nothing when TMDB has no data.
 */
export default function ProviderRow({ item }) {
  const { t } = useTranslation();
  const providers = useItemProviders(item);
  if (!providers?.logos?.length) return null;

  return (
    <div className="provider-row">
      <span className="provider-row__label">
        {providers.kind === "network" ? t("detail.network") : t("detail.whereToWatch")}
      </span>
      {providers.logos.map((logo) => (
        <span className="provider-chip" key={logo.id ?? logo.name} title={logo.name}>
          {logo.logo ? (
            <img src={imgUrl(logo.logo, "w92")} alt="" loading="lazy" />
          ) : null}
          <span className="provider-chip__name">{logo.name}</span>
        </span>
      ))}
    </div>
  );
}
