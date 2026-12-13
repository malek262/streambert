import { localDate } from "./dates.mjs";
import { MOVIE_GENRES, TV_GENRES } from "./discovery.mjs";

const names = new Map([...MOVIE_GENRES, ...TV_GENRES].map((g) => [g.id, g.name]));

export function cardGenres(item) {
  const labels = new Map();
  const seen = new Set();
  for (const genre of [item.genres, item.genre_ids].filter(Array.isArray).flat()) {
    const id = genre?.id ?? genre;
    const label =
      genre?.name ||
      names.get(Number(id)) ||
      (typeof id === "string" && !/^\d+$/.test(id) ? id : "");
    if (!label || seen.has(String(id))) continue;
    seen.add(String(id));
    labels.set(label.toLowerCase(), labels.get(label.toLowerCase()) ?? label);
    if (labels.size === 2) break;
  }
  return [...labels.values()];
}

export function calendarMonth(year, month, weekStart) {
  const offset = (new Date(year, month, 1).getDay() - weekStart + 7) % 7;
  const days = new Date(year, month + 1, 0).getDate();
  return Array.from({ length: offset + days }, (_, index) =>
    index < offset ? null : localDate(new Date(year, month, index - offset + 1)),
  );
}

export function rangeFill(value, min, max) {
  const fraction = max > min ? (value - min) / (max - min) : 0;
  return `${Math.max(0, Math.min(1, fraction)) * 100}%`;
}
