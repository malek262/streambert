// ── Discover taxonomy ───────────────────────────────────────────────────────
// Genre, language and country lists used to be hard-coded, so they drifted the
// moment TMDB added a genre or a language. They are now fetched from TMDB and
// cached for a month; the built-in lists stay as the offline fallback.

import { useEffect, useState } from "react";
import { tmdbFetch } from "./api";
import { storage } from "./storage";
import {
  MOVIE_GENRES,
  TV_GENRES,
  ORIGIN_COUNTRIES,
  LANGUAGE_OPTIONS,
} from "./discovery.mjs";

const CACHE_KEY = "discoverTaxonomyCache";
const TTL = 30 * 24 * 60 * 60 * 1000;

const readCache = () => {
  const cache = storage.get(CACHE_KEY);
  return cache && typeof cache === "object" ? cache : {};
};

const writeCache = (cache) => storage.set(CACHE_KEY, cache);

const toGenres = (data) =>
  (data?.genres || [])
    .filter((genre) => Number.isFinite(Number(genre?.id)) && genre?.name)
    .map((genre) => ({ id: Number(genre.id), name: genre.name }));

const toLanguages = (data) =>
  (Array.isArray(data) ? data : [])
    .filter((row) => row?.iso_639_1)
    .map((row) => ({
      value: row.iso_639_1,
      label: row.english_name || row.name || row.iso_639_1,
    }))
    .sort((a, b) => a.label.localeCompare(b.label));

const toCountries = (data) =>
  (Array.isArray(data) ? data : [])
    .filter((row) => row?.iso_3166_1)
    .map((row) => ({
      value: row.iso_3166_1,
      label: row.english_name || row.native_name || row.iso_3166_1,
    }))
    .sort((a, b) => a.label.localeCompare(b.label));

/**
 * @param {"movie"|"tv"} mediaType
 * @param {string} apiKey
 * @returns {{genres: Array, languages: Array, countries: Array}}
 */
export default function useDiscoverTaxonomy(mediaType, apiKey) {
  const [state, setState] = useState(() => {
    const cache = readCache();
    const now = Date.now();
    const fresh = (key) => cache[key] && now - (cache[key].ts || 0) < TTL;
    return {
      genres:
        fresh(`genres:${mediaType}`) && cache[`genres:${mediaType}`].value.length
          ? cache[`genres:${mediaType}`].value
          : mediaType === "tv"
            ? TV_GENRES
            : MOVIE_GENRES,
      languages: fresh("languages") && cache.languages.value.length
        ? cache.languages.value
        : LANGUAGE_OPTIONS,
      countries: fresh("countries") && cache.countries.value.length
        ? cache.countries.value
        : ORIGIN_COUNTRIES,
    };
  });

  useEffect(() => {
    if (!apiKey) return undefined;
    let cancelled = false;
    const cache = readCache();
    const now = Date.now();
    const genreKey = `genres:${mediaType}`;
    const jobs = [];
    if (!cache[genreKey] || now - (cache[genreKey].ts || 0) > TTL) {
      jobs.push(
        tmdbFetch(`/genre/${mediaType === "tv" ? "tv" : "movie"}/list`, apiKey)
          .then((data) => {
            const value = toGenres(data);
            if (!value.length) return;
            cache[genreKey] = { value, ts: Date.now() };
            if (!cancelled) setState((prev) => ({ ...prev, genres: value }));
          })
          .catch(() => {}),
      );
    }
    if (!cache.languages || now - (cache.languages.ts || 0) > TTL) {
      jobs.push(
        tmdbFetch("/configuration/languages", apiKey)
          .then((data) => {
            const value = toLanguages(data);
            if (!value.length) return;
            cache.languages = { value, ts: Date.now() };
            if (!cancelled) setState((prev) => ({ ...prev, languages: value }));
          })
          .catch(() => {}),
      );
    }
    if (!cache.countries || now - (cache.countries.ts || 0) > TTL) {
      jobs.push(
        tmdbFetch("/configuration/countries", apiKey)
          .then((data) => {
            const value = toCountries(data);
            if (!value.length) return;
            cache.countries = { value, ts: Date.now() };
            if (!cancelled) setState((prev) => ({ ...prev, countries: value }));
          })
          .catch(() => {}),
      );
    }
    if (!jobs.length) return undefined;
    Promise.all(jobs).then(() => {
      if (!cancelled) writeCache(cache);
    });
    return () => {
      cancelled = true;
    };
  }, [mediaType, apiKey]);

  return state;
}
