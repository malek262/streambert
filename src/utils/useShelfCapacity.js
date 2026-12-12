import { useEffect, useState } from "react";
import { estimateContentWidth, shelfCapacity } from "./shelfLayout.mjs";

/**
 * Column count / card count for the home shelves, measured from the main
 * content column. Fetchers use it to request exactly as many items as a shelf
 * can show, instead of a hard-coded number.
 */
export default function useShelfCapacity(options = {}) {
  const [capacity, setCapacity] = useState(() =>
    shelfCapacity(estimateContentWidth(), options),
  );

  useEffect(() => {
    const update = () => setCapacity(shelfCapacity(estimateContentWidth(), options));
    update();
    window.addEventListener("resize", update);
    const main = document.querySelector(".main");
    let observer = null;
    if (main && typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(update);
      observer.observe(main);
    }
    return () => {
      window.removeEventListener("resize", update);
      observer?.disconnect();
    };
    // options are static per call site
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return capacity;
}
