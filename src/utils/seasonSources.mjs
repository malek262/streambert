import {
  getGroupedSources,
  sourceIsDisabled,
  sourceIsTitleResolved,
  sourceNoDownload,
  sourceResolver,
} from "./playerSources.mjs";

/**
 * The servers a season job can be queued on, and the order an episode is
 * looked for on the others. Only the sources the main process can resolve on
 * its own are offered.
 */

// Fastest first, from the measured resolves: Akwam answers with a direct MP4,
// Cinemana through its own proxy, the rest need one or two more hops. FaselHD
// is left out: it hides its stream in a player page and cannot be downloaded.
export const SEASON_FALLBACK_ORDER = [
  "akwam",
  "cinemana",
  "wecima",
  "mycima",
  "alooytv",
  "shahid4u",
  "lodynet",
  "embedwaveNative",
];

/** The source groups, without the servers a queue cannot use. */
export function seasonSourceGroups() {
  return getGroupedSources({ type: "tv" })
    .map((group) => ({
      ...group,
      sources: group.sources.filter(
        (source) =>
          sourceIsTitleResolved(source.id) &&
          !sourceNoDownload(source.id) &&
          !sourceIsDisabled(source.id),
      ),
    }))
    .filter((group) => group.sources.length > 0);
}

/** The other servers of a job, in the order an episode is looked for on them. */
export function seasonFallbacks(groups, sourceId) {
  const usable = groups
    .flatMap((group) => group.sources)
    .map((source) => ({ sourceId: source.id, resolver: sourceResolver(source.id) }));
  const known = SEASON_FALLBACK_ORDER.map((id) =>
    usable.find((item) => item.sourceId === id),
  ).filter(Boolean);
  const rest = usable.filter(
    (item) => !SEASON_FALLBACK_ORDER.includes(item.sourceId),
  );
  return [...known, ...rest].filter((item) => item.sourceId !== sourceId);
}
