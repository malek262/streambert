import { useTranslation } from "react-i18next";
import ProviderMark from "./ProviderMark";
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
    <div className={`provider-row provider-row--${providers.kind}`}>
      <span className="provider-row__label">
        {t(providers.kind === "network" ? "detail.network" : "detail.whereToWatch")}
      </span>
      {providers.logos.map((logo) => (
        <ProviderMark key={`${logo.id ?? logo.name}:${logo.logo}`} {...logo} />
      ))}
    </div>
  );
}
