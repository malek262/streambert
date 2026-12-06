import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { imgUrl } from "../utils/api";
import { useMdblistRatings } from "../utils/mdblist";
import { PlayIcon, ChevronLeftIcon, ChevronRightIcon } from "./Icons";
import { ImdbIcon, TmdbIcon } from "./BrandIcons";

const MAX_SLIDES = 8;
const AUTOPLAY_MS = 6500;

/**
 * Home hero: a slider over the trending movies.
 *
 * Only the active slide and its neighbours are mounted, so the hero never holds
 * more than three backdrops in memory. The next backdrop is fetched one slide
 * ahead, which makes each transition start from an already decoded image.
 */
export default function HeroCarousel({ items = [], onSelect }) {
  const { t } = useTranslation();

  const slides = useMemo(
    () =>
      (items || [])
        .filter((item) => item?.backdrop_path)
        .slice(0, MAX_SLIDES),
    [items],
  );
  const count = slides.length;

  const [active, setActive] = useState(0);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const paused = hovered || focused;
  const touchStartX = useRef(null);

  const { ratings } = useMdblistRatings(slides);

  // Clamp when the list shrinks (language switch, refreshed trending).
  useEffect(() => {
    if (active >= count) setActive(0);
  }, [active, count]);

  const go = useCallback(
    (next) => {
      if (count < 2) return;
      setActive(((next % count) + count) % count);
    },
    [count],
  );

  useEffect(() => {
    if (count < 2 || paused) return undefined;
    const id = setInterval(() => setActive((i) => (i + 1) % count), AUTOPLAY_MS);
    return () => clearInterval(id);
  }, [count, paused, active]);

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

  const imdb = Number(ratings?.[`movie_${current.id}`]?.imdb?.value);
  const hasImdb = Number.isFinite(imdb) && imdb > 0;
  const tmdb = Number(current.vote_average);
  const hasTmdb = Number.isFinite(tmdb) && tmdb > 0;
  const year = (current.release_date || "").slice(0, 4);
  const select = () => onSelect?.({ ...current, media_type: "movie" });

  const mounted = new Set([
    active,
    (active + 1) % count,
    (active - 1 + count) % count,
  ]);

  return (
    <section
      className={`hero hero-slider${paused ? " hero-slider--paused" : ""}`}
      aria-roledescription="carousel"
      aria-label={t("home.heroType")}
      tabIndex={0}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        // Focus moving between controls inside the hero keeps it paused.
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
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
            key={slide.id ?? index}
            className={`hero-bg hero-slide${index === active ? " hero-slide--active" : ""}`}
            style={{
              backgroundImage: `url(${imgUrl(slide.backdrop_path, "w1280")})`,
            }}
            aria-hidden={index !== active}
          />
        ) : null,
      )}
      <div className="hero-gradient" />

      <div className="hero-content" key={current.id ?? active}>
        <div className="hero-title">{current.title || current.name}</div>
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
          <span>{t("common.movie")}</span>
        </div>
        {current.overview && (
          <p className="hero-overview">{current.overview}</p>
        )}
        <div className="hero-actions">
          <button className="btn btn-primary" onClick={select}>
            <PlayIcon /> {t("home.watchNow")}
          </button>
          <button className="btn btn-secondary" onClick={select}>
            {t("home.moreInfo")}
          </button>
        </div>
        {count > 1 && (
          <div className="hero-segments" role="tablist" aria-label={t("home.heroType")}>
            {slides.map((slide, index) => (
              <button
                key={slide.id ?? index}
                type="button"
                role="tab"
                aria-selected={index === active}
                aria-label={slide.title || slide.name}
                className={`hero-segment${index === active ? " hero-segment--active" : ""}`}
                onClick={() => setActive(index)}
              >
                {index === active && (
                  <span
                    className="hero-segment__fill"
                    style={{ animationDuration: `${AUTOPLAY_MS}ms` }}
                  />
                )}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* The poster anchors the right side: the backdrop stays full-bleed and
          dims towards that edge, so the poster reads as a foreground object
          instead of covering the scene. */}
      {current.poster_path && (
        <div className="hero-poster" key={`poster-${current.id ?? active}`}>
          <img src={imgUrl(current.poster_path, "w500")} alt="" draggable={false} />
        </div>
      )}

      {count > 1 && (
        <>
          <button
            className="hero-arrow hero-arrow--left"
            onClick={() => go(active - 1)}
            aria-label={t("common.previous")}
          >
            <ChevronLeftIcon size={22} />
          </button>
          <button
            className="hero-arrow hero-arrow--right"
            onClick={() => go(active + 1)}
            aria-label={t("common.next")}
          >
            <ChevronRightIcon size={22} />
          </button>
        </>
      )}
    </section>
  );
}
