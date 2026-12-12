import { useEffect, useMemo, useState } from "react";
import { imgUrl } from "../utils/api";
import { pickBackdrop } from "../utils/backdrop.mjs";

/**
 * Detail-page backdrop: the best textless still, faded in once it is decoded so
 * the hero never flashes an empty frame.
 */
export default function DetailBackdrop({ path, backdrops }) {
  const chosen = useMemo(() => pickBackdrop(path, backdrops), [path, backdrops]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setLoaded(false);
  }, [chosen]);

  if (!chosen) return null;

  return (
    <div className={`detail-bg${loaded ? " detail-bg--loaded" : ""}`}>
      <img
        src={imgUrl(chosen, "w1280")}
        alt=""
        decoding="async"
        onLoad={() => setLoaded(true)}
      />
    </div>
  );
}
