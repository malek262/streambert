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
    setCanLeft(track.scrollLeft > 1);
    setCanRight(track.scrollLeft + track.clientWidth < track.scrollWidth - 1);
  }, []);

  const measure = useCallback(() => {
    updateEdges();
    const track = trackRef.current;
    if (!track) return;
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
      left: direction * Math.max(track.clientWidth * 0.85, 240),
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
