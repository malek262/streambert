import { clearTmdbCache } from "./api";
import { clearMediaMetaCache } from "./mediaMeta";
import { clearSimilarCache } from "./useSimilar";
import { clearRatingsCache } from "./useRatings";

/**
 * Drop every in-memory renderer cache.
 *
 * `clearAppCaches` removes the persisted keys; the modules keep a session copy
 * of the same data, so "Clear cache" has to reset both to be honest.
 */
export function resetRendererCaches() {
  clearTmdbCache();
  clearMediaMetaCache();
  clearSimilarCache();
  clearRatingsCache();
}
