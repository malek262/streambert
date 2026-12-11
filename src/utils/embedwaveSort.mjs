// ── Ordering for the native EmbedWave server picker ──────────────────────────
// The picker lists every provider that answered for a title, and the viewer
// reads it top-down, so the order is the ranking: a server with a playable
// file comes before one without, the higher resolution comes first, and two
// servers of equal quality are separated by how fast they answered.
//
// Pure module: no DOM, no network, no Electron (see test/embedwave-sort.test.mjs).

const UNUSABLE_STATUSES = new Set([
  "cooldown",
  "timeout",
  "skipped",
  "error",
  "pending",
  "empty",
]);

/** A provider that answered with at least one file the app can play. */
export function providerIsUsable(provider) {
  if (!provider || provider.unavailable) return false;
  if (UNUSABLE_STATUSES.has(provider.status)) return false;
  return (Number(provider.count) || 0) > 0;
}

const resolutionOf = (entry) => {
  const value = Number(entry?.resolution ?? entry?.bestResolution);
  return Number.isFinite(value) && value > 0 ? value : 0;
};

const latencyOf = ({ latencyMs } = {}) =>
  Number.isFinite(latencyMs) && latencyMs >= 0 ? latencyMs : Infinity;

const sizeOf = (entry) => {
  const value = Number(entry?.sizeGB);
  return Number.isFinite(value) && value > 0 ? value : 0;
};

/**
 * Providers in the order the picker shows them.
 * @param {Array<object>} providers entries as `resolve-embedwave-source` reports them
 * @returns {Array<object>} a new array; the input is never mutated
 */
export function sortProviders(providers) {
  return [...(providers || [])].sort((a, b) => {
    const usableA = providerIsUsable(a) ? 1 : 0;
    const usableB = providerIsUsable(b) ? 1 : 0;
    if (usableA !== usableB) return usableB - usableA;

    const resolutionA = resolutionOf(a);
    const resolutionB = resolutionOf(b);
    if (resolutionA !== resolutionB) return resolutionB - resolutionA;

    const latencyA = latencyOf(a);
    const latencyB = latencyOf(b);
    if (latencyA !== latencyB) return latencyA - latencyB;

    const countA = Number(a?.count) || 0;
    const countB = Number(b?.count) || 0;
    if (countA !== countB) return countB - countA;

    return String(a?.name || a?.id || "").localeCompare(
      String(b?.name || b?.id || ""),
    );
  });
}

/**
 * The files of one provider: playable first, then the sharper and larger file.
 * @param {Array<object>} sources entries as `mode: "sources"` returns them
 * @returns {Array<object>} a new array; the input is never mutated
 */
export function sortSources(sources) {
  return [...(sources || [])].sort((a, b) => {
    const playableA = a?.playable ? 1 : 0;
    const playableB = b?.playable ? 1 : 0;
    if (playableA !== playableB) return playableB - playableA;

    const resolutionA = resolutionOf(a);
    const resolutionB = resolutionOf(b);
    if (resolutionA !== resolutionB) return resolutionB - resolutionA;

    const sizeA = sizeOf(a);
    const sizeB = sizeOf(b);
    if (sizeA !== sizeB) return sizeB - sizeA;

    return String(a?.label || "").localeCompare(String(b?.label || ""));
  });
}
