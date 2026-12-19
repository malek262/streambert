import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { imgUrl } from "../utils/api";
import { useMdblistRatings } from "../utils/mdblist";
import { storage, STORAGE_KEYS } from "../utils/storage";
import {
  BookmarkFillIcon,
  BookmarkIcon,
  PlayIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
} from "./Icons";
import { ImdbIcon, TmdbIcon } from "./BrandIcons";
import { RatingChips } from "./RatingsPanel";

const MAX_SLIDES = 8;
const AUTOPLAY_MS = 6500;
// Autoplay resumes this long after the pointer stops moving inside the hero.
const IDLE_RESUME_MS = 2500;

/**
 * Home hero: a slider over the trending titles.
 *
 * Only the active slide and its neighbours are mounted, so the hero never holds
 * more than three backdrops in memory. The next backdrop is fetched one slide
 * ahead, which makes each transition start from an already decoded image.
 *
 * The progress bar and the slide change come from one clock: the bar is written
 * from the same elapsed time that triggers the advance, so it can never finish
 * without the slide changing (or the other way round).
 */
export default function HeroCarousel({ items = [], onSelect, onToggleSave, isSaved }) {
  const { t } = useTranslation();

  const slides = useMemo(
    () => (items || []).filter((item) => item?.backdrop_path).slice(0, MAX_SLIDES),
    [items],
  );
  const count = slides.length;

  const [active, setActive] = useState(0);
  // Autoplay pauses for a reason, never by accident: a pointer resting on the
  // hero used to freeze the carousel for as long as it stayed there.
  const [pointerActive, setPointerActive] = useState(false);
  const [controlsHover, setControlsHover] = useState(false);
  const [keyboardFocus, setKeyboardFocus] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [offscreen, setOffscreen] = useState(false);
  const heroRef = useRef(null);
  useEffect(() => {
    if (!count || !heroRef.current || typeof IntersectionObserver === "undefined")
      return;
    const observer = new IntersectionObserver(([entry]) =>
      setOffscreen(!entry.isIntersecting),
    );
    observer.observe(heroRef.current);
    return () => observer.disconnect();
  }, [count]);
  const paused =
    stopped || offscreen || pointerActive || controlsHover || keyboardFocus;
  const touchStartX = useRef(null);
  const idleTimerRef = useRef(null);

  // Autoplay is motion: honour both the OS setting and the app's own
  // "reduce animations" toggle.
  const [motionAllowed, setMotionAllowed] = useState(() => {
    if (typeof window === "undefined") return false;
    const prefers = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    const appSetting = !!storage.get(STORAGE_KEYS.REDUCE_ANIMATIONS);
    return !prefers && !appSetting;
  });
  useEffect(() => {
    const query = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const update = () =>
      setMotionAllowed(!query?.matches && !storage.get(STORAGE_KEYS.REDUCE_ANIMATIONS));
    query?.addEventListener?.("change", update);
    window.addEventListener("streambert:appearance-changed", update);
    return () => {
      query?.removeEventListener?.("change", update);
      window.removeEventListener("streambert:appearance-changed", update);
    };
  }, []);

  const { ratings } = useMdblistRatings(slides);

  // Clamp when the list shrinks (language switch, refreshed trending).
  useEffect(() => {
    if (active >= count) setActive(0);
  }, [active, count]);

  const elapsedRef = useRef(0);
  const fillRef = useRef(null);

  const go = useCallback(
    (next) => {
      if (count < 2) return;
      elapsedRef.current = 0;
      setActive(((next % count) + count) % count);
    },
    [count],
  );

  // One clock drives both the bar and the advance.
  useEffect(() => {
    if (count < 2 || paused || !motionAllowed) return undefined;
    let frame = 0;
    let last = performance.now();
    const tick = (now) => {
      // A background tab or a long frame must not fast-forward the carousel.
      const delta = Math.min(now - last, 100);
      last = now;
      elapsedRef.current += delta;
      if (elapsedRef.current >= AUTOPLAY_MS) {
        elapsedRef.current = 0;
        setActive((index) => (index + 1) % count);
        return;
      }
      if (fillRef.current) {
        fillRef.current.style.transform = `scaleX(${elapsedRef.current / AUTOPLAY_MS})`;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [count, paused, motionAllowed, active]);

  const markPointerActive = useCallback(() => {
    setPointerActive(true);
    if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    idleTimerRef.current = setTimeout(() => setPointerActive(false), IDLE_RESUME_MS);
  }, []);

  const releasePointer = useCallback(() => {
    if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    setPointerActive(false);
  }, []);

  useEffect(
    () => () => {
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    },
    [],
  );

  // Warm the next backdrop so the transition never waits on the network.
  useEffect(() => {
    if (count < 2) return;
    const next = slides[(active + 1) % count];
    const url = imgUrl(next?.backdrop_path, "w1280");
    if (!url) return;
    const image = new Image();
    image.src = url;
  }, [active, count, slides]);

  const current = slides[active] || null;
  if (!current) return null;

  const mediaType = current.media_type === "tv" ? "tv" : "movie";
  const imdb = Number(ratings?.[`${mediaType}_${current.id}`]?.imdb?.value);
  const hasImdb = Number.isFinite(imdb) && imdb > 0;
  const tmdb = Number(current.vote_average);
  const hasTmdb = Number.isFinite(tmdb) && tmdb > 0;
  const year = (current.release_date || current.first_air_date || "").slice(0, 4);

  // The two CTAs used to call the same handler. "Watch Now" opens the title
  // and starts playback; "More Info" only opens the detail page.
  const open = (autoplay) =>
    onSelect?.({ ...current, media_type: mediaType, autoplay });

  const mounted = new Set([active, (active + 1) % count, (active - 1 + count) % count]);

  // Hovering a control keeps the current slide in place while the user aims.
  const controlHover = {
    onMouseEnter: () => setControlsHover(true),
    onMouseLeave: () => setControlsHover(false),
  };

  return (
    <section
      className="hero hero-slider"
      ref={heroRef}
      aria-roledescription="carousel"
      aria-label={t("home.heroType")}
      tabIndex={0}
      onMouseMove={markPointerActive}
      onMouseLeave={releasePointer}
      onFocus={(event) => {
        // Only keyboard focus pauses: a mouse click on a button must not freeze
        // the carousel for as long as that button keeps the focus.
        if (event.target.matches?.(":focus-visible")) setKeyboardFocus(true);
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setKeyboardFocus(false);
        }
      }}
      onKeyDown={(event) => {
        if (event.key === "ArrowRight") {
          event.preventDefault();
          go(active + 1);
        } else if (event.key === "ArrowLeft") {
          event.preventDefault();
          go(active - 1);
        }
      }}
      onTouchStart={(event) => {
        touchStartX.current = event.touches[0]?.clientX ?? null;
      }}
      onTouchEnd={(event) => {
        if (touchStartX.current == null) return;
        const delta = (event.changedTouches[0]?.clientX ?? 0) - touchStartX.current;
        touchStartX.current = null;
        if (Math.abs(delta) < 40) return;
        go(delta < 0 ? active + 1 : active - 1);
      }}
    >
      {slides.map((slide, index) =>
        mounted.has(index) ? (
          <div
            key={`${slide.media_type || "movie"}_${slide.id ?? index}`}
            className={`hero-bg hero-slide${index === active ? " hero-slide--active" : ""}`}
            style={{
              backgroundImage: `url(${imgUrl(slide.backdrop_path, "w1280")})`,
            }}
            aria-hidden={index !== active}
          />
        ) : null,
      )}
      <div className="hero-gradient" />

      {/* Copy sits inside the page gutter, so the row keeps the hero image
          clear on the right. */}
      <div className="hero-inner">
        <div className="hero-content" key={`${mediaType}_${current.id ?? active}`}>
          <h1 className="hero-title" title={current.title || current.name}>
            {current.title || current.name}
          </h1>
          <div className="hero-meta">
            {hasImdb ? (
              <span className="hero-rating">
                <ImdbIcon height={16} />
                {imdb.toFixed(1)}
              </span>
            ) : hasTmdb ? (
              <span className="hero-rating">
                <TmdbIcon height={16} />
                {tmdb.toFixed(1)}
              </span>
            ) : null}
            {year && <span>{year}</span>}
            <span>{mediaType === "tv" ? t("common.series") : t("common.movie")}</span>
            {/* The headline mark stays; the other sources sit beside it. */}
            <RatingChips
              ratings={ratings?.[`${mediaType}_${current.id}`]}
              exclude={hasImdb ? "imdb" : "tmdb"}
              limit={3}
            />
          </div>
          {current.overview && <p className="hero-overview">{current.overview}</p>}
          <div className="hero-actions" {...controlHover}>
            <button className="btn btn-primary" onClick={() => open(true)}>
              <PlayIcon /> {t("home.watchNow")}
            </button>
            <button className="btn btn-secondary" onClick={() => open(false)}>
              {t("home.moreInfo")}
            </button>
            {onToggleSave && (
              <button
                type="button"
                className="btn hero-save"
                aria-label={isSaved?.(current) ? t("movie.saved") : t("movie.save")}
                title={isSaved?.(current) ? t("movie.saved") : t("movie.save")}
                aria-pressed={!!isSaved?.(current)}
                onClick={() => onToggleSave(current)}
              >
                {isSaved?.(current) ? <BookmarkFillIcon /> : <BookmarkIcon />}
              </button>
            )}
          </div>
          {count > 1 && (
            <div
              className="hero-segments"
              role="group"
              aria-label={t("home.heroType")}
              {...controlHover}
            >
              {motionAllowed && (
                <button
                  type="button"
                  className="hero-play-clock"
                  aria-label={t(stopped ? "home.resumeSlides" : "home.pauseSlides")}
                  onClick={() => setStopped((value) => !value)}
                >
                  {stopped ? (
                    <PlayIcon />
                  ) : (
                    <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                      <path d="M3 2h3v12H3zm7 0h3v12h-3z" />
                    </svg>
                  )}
                </button>
              )}
              {slides.map((slide, index) => (
                <button
                  key={`${slide.media_type || "movie"}_${slide.id ?? index}`}
                  type="button"
                  aria-pressed={index === active}
                  aria-label={slide.title || slide.name}
                  className={`hero-segment${index === active ? " hero-segment--active" : ""}`}
                  onClick={() => go(index)}
                >
                  {index === active && motionAllowed && (
                    <span className="hero-segment__fill" ref={fillRef} />
                  )}
                </button>
              ))}
              <span className="hero-count">
                {active + 1} / {count}
              </span>
            </div>
          )}
        </div>
      </div>

      {count > 1 && (
        <>
          <button
            className="hero-arrow hero-arrow--left"
            onClick={() => go(active - 1)}
            aria-label={t("common.previous")}
            {...controlHover}
          >
            <ChevronLeftIcon size={22} />
          </button>
          <button
            className="hero-arrow hero-arrow--right"
            onClick={() => go(active + 1)}
            aria-label={t("common.next")}
            {...controlHover}
          >
            <ChevronRightIcon size={22} />
          </button>
        </>
      )}
    </section>
  );
}
