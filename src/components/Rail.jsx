import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronLeftIcon, ChevronRightIcon } from "./Icons";

/**
 * Horizontally scrollable strip with edge chevrons.
 *
 * Direction buttons live in the page gutters, outside the scrolling track.
 */
export default function Rail({ children, className = "", label }) {
  const { t } = useTranslation();
  const trackRef = useRef(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

  const updateEdges = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    // Snap padding and fractional zoom can leave a few pixels at either edge.
    const distance = track.scrollWidth - track.clientWidth;
    setCanLeft(distance > 8 && track.scrollLeft > 8);
    setCanRight(distance - track.scrollLeft > 8);
  }, []);

  const measure = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    // Fit whole posters across the viewport, including the rank's left margin.
    const first = track.firstElementChild;
    if (first?.matches(".rank-card, .card, .cw-card, .collection-card")) {
      const style = getComputedStyle(track);
      const gap = parseFloat(style.columnGap) || 0;
      const width =
        track.clientWidth -
        parseFloat(style.paddingLeft) -
        parseFloat(style.paddingRight);
      const target = parseFloat(style.getPropertyValue("--rail-target")) || 160;
      const columns = Math.max(1, Math.round((width + gap) / (target + gap)));
      track.style.setProperty("--rail-width", `${(width + gap) / columns - gap}px`);
    }
    updateEdges();
    const artwork = track.querySelector(
      ".card-poster, .rank-card__poster, .cw-card__art, .cast-avatar img",
    );
    if (artwork) {
      const bounds = artwork.getBoundingClientRect();
      const center = bounds.top - track.getBoundingClientRect().top + bounds.height / 2;
      track.parentElement.style.setProperty("--rail-center", `${center}px`);
    }
  }, [updateEdges]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return undefined;
    measure();
    track.addEventListener("scroll", updateEdges, { passive: true });
    const size =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    size?.observe(track);
    if (track.firstElementChild) size?.observe(track.firstElementChild);
    // Items arriving or leaving change the scroll width without changing the
    // track's own box, so the children are watched as well.
    const items =
      typeof MutationObserver === "undefined" ? null : new MutationObserver(measure);
    items?.observe(track, { childList: true, subtree: true });
    return () => {
      track.removeEventListener("scroll", updateEdges);
      size?.disconnect();
      items?.disconnect();
    };
  }, [measure, updateEdges]);

  const scrollBy = useCallback((direction) => {
    const track = trackRef.current;
    if (!track) return;
    track.scrollBy({
      left:
        direction *
        (track.clientWidth + (parseFloat(getComputedStyle(track).columnGap) || 0)),
      behavior:
        document.body.classList.contains("no-anim") ||
        window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "instant"
          : "smooth",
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
        className={`rail-track${canRight ? " rail-track--more" : ""}`}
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
