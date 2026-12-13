import { useState } from "react";
import { useTranslation } from "react-i18next";
import { imgUrl } from "../utils/api";
import { useItemProviders } from "../utils/providers";

function ProviderMark({ logo, name }) {
  const [failed, setFailed] = useState(false);
  if (!logo || failed) return <span className="provider-chip__name">{name}</span>;
  return (
    <img
      src={imgUrl(logo, "w185")}
      alt={name}
      title={name}
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
}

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
