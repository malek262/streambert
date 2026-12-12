// ── One line that says what a file is ───────────────────────────────────────
// The picker's file rows, the "now playing" line and the loading screen all
// describe the same normalized source (src/ipc/embedwave.js), so the wording
// lives here instead of being retyped in three components.
//
// Pure module: no DOM, no network, no Electron.

/** "1080p · 2.10 GB · english · WEB-DL" — empty when nothing is known. */
export function sourceSummary(source) {
  const parts = [];
  if (source?.resolution) parts.push(`${source.resolution}p`);
  if (Number.isFinite(source?.sizeGB)) {
    parts.push(
      source.sizeGB >= 1
        ? `${source.sizeGB.toFixed(2)} GB`
        : `${Math.max(1, Math.round(source.sizeGB * 1024))} MB`,
    );
  }
  if (source?.audio?.length) parts.push(source.audio.join("/"));
  if (source?.tags?.length) parts.push(source.tags.join(" "));
  return parts.join(" · ");
}

/** "4K" for 2160 and above, "1080p" below it, null when the height is unknown. */
export function resolutionChip(resolution) {
  const value = Number(resolution);
  if (!Number.isFinite(value) || value <= 0) return null;
  return value >= 2160 ? "4K" : `${value}p`;
}
