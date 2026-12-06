import { useCallback, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { imgUrl } from "../utils/api";
import { ChevronLeftIcon, ChevronRightIcon } from "./Icons";

const ROW_SIZE = 14;

const normalizeCastPerson = (person) => {
  if (Array.isArray(person.roles)) {
    return {
      ...person,
      characterList: person.roles.map((role) => role.character).filter(Boolean),
    };
  }
  return {
    ...person,
    characterList: person.character ? [person.character] : [],
  };
};

const normalizeCrewPerson = (person) => {
  if (Array.isArray(person.jobs)) {
    return { ...person, jobList: person.jobs.map((job) => job.job) };
  }
  return { ...person, jobList: person.job ? [person.job] : [] };
};

// Keep the first entry per person id (crew can list one person many times).
const dedupeById = (people) => {
  const seen = new Set();
  return people.filter((person) => {
    if (person?.id == null || seen.has(person.id)) return false;
    seen.add(person.id);
    return true;
  });
};

const WRITER_JOBS = ["Screenplay", "Writer", "Story", "Novel"];

function PersonAvatar({ person, onOpen }) {
  const subtitle = person.characterList?.join(", ") || person.jobList?.join(", ") || "";
  return (
    <button
      className="cast-avatar"
      onClick={() => onOpen(person)}
      title={subtitle ? `${person.name} — ${subtitle}` : person.name}
    >
      <span className="cast-avatar__photo">
        {person.profile_path ? (
          <img src={imgUrl(person.profile_path, "w185")} alt="" loading="lazy" />
        ) : (
          <span className="cast-avatar__initial">{person.name?.[0] ?? "?"}</span>
        )}
      </span>
      <span className="cast-avatar__name">{person.name}</span>
      {subtitle && <span className="cast-avatar__role">{subtitle}</span>}
    </button>
  );
}

function CrewGroup({ title, people }) {
  if (!people.length) return null;
  return (
    <div className="cast-crew__group">
      <div className="cast-crew__title">{title}</div>
      <div className="cast-crew__people">
        {people.map((person) => (
          <span className="cast-crew__person" key={person.id}>
            {person.name}
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * Cast, inline on the detail page: one row of round portraits, with a "more"
 * control that unfolds the rest and the crew. No modal, no extra click.
 */
export default function CastSection({ cast = [], crew = [], creators = [] }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const railRef = useRef(null);

  const people = useMemo(() => dedupeById(cast.map(normalizeCastPerson)), [cast]);
  const directors = useMemo(
    () =>
      dedupeById(
        crew
          .map(normalizeCrewPerson)
          .filter((person) => person.jobList.includes("Director")),
      ),
    [crew],
  );
  const writers = useMemo(
    () =>
      dedupeById(
        crew
          .map(normalizeCrewPerson)
          .filter((person) => person.jobList.some((job) => WRITER_JOBS.includes(job))),
      ),
    [crew],
  );

  const openPerson = useCallback((person) => {
    window.electron?.openExternal?.(
      `https://www.themoviedb.org/person/${person.id}`,
    );
  }, []);

  const scroll = useCallback((direction) => {
    const rail = railRef.current;
    if (!rail) return;
    rail.scrollBy({ left: direction * rail.clientWidth * 0.8, behavior: "smooth" });
  }, []);

  if (!people.length && !directors.length && !writers.length && !creators.length) {
    return null;
  }

  const row = expanded ? people : people.slice(0, ROW_SIZE);
  const hidden = people.length - row.length;

  return (
    <section className="section cast-inline">
      <div className="cast-inline__head">
        <div className="section-title">{t("cast.cast")}</div>
        {people.length > ROW_SIZE && (
          <button
            className="cast-inline__toggle"
            onClick={() => setExpanded((open) => !open)}
            aria-expanded={expanded}
          >
            {expanded
              ? t("cast.showLess")
              : t("cast.showAll", { count: people.length })}
            <ChevronRightIcon size={15} />
          </button>
        )}
      </div>

      {people.length > 0 && (
        <div className="cast-rail-wrap">
          <button
            className="cast-rail-btn cast-rail-btn--left"
            onClick={() => scroll(-1)}
            aria-label={t("common.previous")}
          >
            <ChevronLeftIcon size={18} />
          </button>
          <div className="cast-rail" ref={railRef}>
            {row.map((person) => (
              <PersonAvatar key={person.id} person={person} onOpen={openPerson} />
            ))}
            {hidden > 0 && (
              <button className="cast-avatar cast-avatar--more" onClick={() => setExpanded(true)}>
                <span className="cast-avatar__photo">+{hidden}</span>
                <span className="cast-avatar__name">{t("cast.more")}</span>
              </button>
            )}
          </div>
          <button
            className="cast-rail-btn cast-rail-btn--right"
            onClick={() => scroll(1)}
            aria-label={t("common.next")}
          >
            <ChevronRightIcon size={18} />
          </button>
        </div>
      )}

      {expanded && (
        <div className="cast-crew">
          <CrewGroup title={t("cast.creators")} people={creators} />
          <CrewGroup title={t("cast.directors")} people={directors} />
          <CrewGroup title={t("cast.writers")} people={writers} />
        </div>
      )}
    </section>
  );
}
