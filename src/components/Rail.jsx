import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronLeftIcon, ChevronRightIcon } from "./Icons";

/**
 * Horizontally scrollable strip with edge chevrons.
 *
 * The chevrons sit on full-height gradient panels at the very edges, so they
 * never cover an item's artwork, and they only exist while there is something
 * to scroll to. The scrollbar is hidden: the row is driven by the arrows,
 * the wheel, touch, or the keyboard.
 */
export default function Rail({ children, className = "", label }) {
  const { t } = useTranslation();
  const trackRef = useRef(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

  const measure = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    setCanLeft(track.scrollLeft > 8);
    setCanRight(track.scrollLeft + track.clientWidth < track.scrollWidth - 8);
  }, []);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return undefined;
    measure();
    track.addEventListener("scroll", measure, { passive: true });
    const size =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    size?.observe(track);
    // Items arriving or leaving change the scroll width without changing the
    // track's own box, so the children are watched as well.
    const items =
      typeof MutationObserver === "undefined"
        ? null
        : new MutationObserver(measure);
    items?.observe(track, { childList: true, subtree: true });
    return () => {
      track.removeEventListener("scroll", measure);
      size?.disconnect();
      items?.disconnect();
    };
  }, [measure]);

  const scrollBy = useCallback((direction) => {
    const track = trackRef.current;
    if (!track) return;
    track.scrollBy({
      left: direction * Math.max(track.clientWidth * 0.85, 240),
      behavior: "smooth",
    });
  }, []);

  return (
    <div className={`rail${className ? ` ${className}` : ""}`}>
      {canLeft && (
        <button
          type="button"
          className="rail-arrow rail-arrow--left"
          onClick={() => scrollBy(-1)}
          aria-label={t("common.previous")}
        >
          <ChevronLeftIcon size={26} />
        </button>
      )}
      <div
        className="rail-track"
        ref={trackRef}
        role="group"
        aria-label={label}
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.key === "ArrowRight") {
            event.preventDefault();
            scrollBy(1);
          } else if (event.key === "ArrowLeft") {
            event.preventDefault();
            scrollBy(-1);
          }
        }}
      >
        {children}
      </div>
      {canRight && (
        <button
          type="button"
          className="rail-arrow rail-arrow--right"
          onClick={() => scrollBy(1)}
          aria-label={t("common.next")}
        >
          <ChevronRightIcon size={26} />
        </button>
      )}
    </div>
  );
}
