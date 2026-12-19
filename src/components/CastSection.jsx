import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { imgUrl } from "../utils/api";
import Rail from "./Rail";
import { ChevronRightIcon } from "./Icons";

const ROW_SIZE = 16;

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
      <span className="cast-avatar__name" title={person.name}>
        {person.name}
      </span>
      {/* Always rendered, even empty, so the character line sits on one
          baseline across the row. */}
      <span className="cast-avatar__role" title={subtitle || undefined}>
        {subtitle}
      </span>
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
 * Cast, inline on the detail page: a rail of round portraits, with a header
 * toggle that unfolds everyone plus the crew. No modal, no extra click, and no
 * pseudo-item in the rail.
 */
export default function CastSection({ cast = [], crew = [], creators = [] }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);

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
    window.electron?.openExternal?.(`https://www.themoviedb.org/person/${person.id}`);
  }, []);

  if (!people.length && !directors.length && !writers.length && !creators.length) {
    return null;
  }

  // Expanded, the whole cast is shown in the rail; collapsed, the first page.
  const row = expanded ? people : people.slice(0, ROW_SIZE);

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

      {people.length > 0 &&
        (expanded ? (
          <div className="cast-grid">
            {row.map((person) => (
              <PersonAvatar key={person.id} person={person} onOpen={openPerson} />
            ))}
          </div>
        ) : (
          <Rail className="cast-rail" label={t("cast.cast")}>
            {row.map((person) => (
              <PersonAvatar key={person.id} person={person} onOpen={openPerson} />
            ))}
          </Rail>
        ))}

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
