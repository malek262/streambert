import { useState } from "react";
import { imgUrl } from "../utils/api";
import { providerBrand } from "../utils/providerNames.mjs";
import netflix from "./marks/netflix.svg";

// Provider and network IDs are unrelated. Reuse one successful asset per
// normalized brand even when the title endpoint returns another variant.
const marks = new Map([["netflix", netflix]]);

export default function ProviderMark({ name, logo, withLabel = false }) {
  const brand = providerBrand(name);
  const fallback = logo ? imgUrl(logo, "w185") : null;
  const [failed, setFailed] = useState([]);
  const src = [marks.get(brand), fallback].find((url) => url && !failed.includes(url));
  if (!src)
    return withLabel ? null : <span className="provider-chip__name">{name}</span>;
  return (
    <img
      className={withLabel ? "db-network-logo" : undefined}
      src={src}
      alt={withLabel ? "" : name}
      title={withLabel ? undefined : name}
      loading="lazy"
      onLoad={() => {
        if (brand && !marks.has(brand)) marks.set(brand, src);
      }}
      onError={() => {
        if (src !== netflix && marks.get(brand) === src) marks.delete(brand);
        setFailed((previous) => [...previous, src]);
      }}
    />
  );
}
