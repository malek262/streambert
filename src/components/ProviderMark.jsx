import { useState } from "react";
import { imgUrl } from "../utils/api";
import { providerBrand } from "../utils/providerNames.mjs";
import netflix from "./marks/netflix.svg";

// Provider and network IDs are unrelated. Reuse one successful asset per
// normalized brand even when the title endpoint returns another variant.
const marks = new Map([["netflix", netflix]]);

// `kind` places a mark inside a list that already prints the full name:
// "network" keeps the wide wordmark, "provider" keeps the square app icon so
// one column of a service list is not a mix of both shapes.
export default function ProviderMark({ name, logo, kind = null }) {
  const brand = providerBrand(name);
  const fallback = logo ? imgUrl(logo, "w185") : null;
  const [failed, setFailed] = useState([]);
  const sources = kind === "provider" ? [fallback] : [marks.get(brand), fallback];
  const src = sources.find((url) => url && !failed.includes(url));
  if (!src) return kind ? null : <span className="provider-chip__name">{name}</span>;
  return (
    <img
      className={
        kind === "network"
          ? "db-network-logo"
          : kind === "provider"
            ? "db-provider-logo"
            : undefined
      }
      src={src}
      alt={kind ? "" : name}
      title={kind ? undefined : name}
      loading="lazy"
      onLoad={() => {
        if (kind !== "provider" && brand && !marks.has(brand)) marks.set(brand, src);
      }}
      onError={() => {
        if (src !== netflix && marks.get(brand) === src) marks.delete(brand);
        setFailed((previous) => [...previous, src]);
      }}
    />
  );
}
