// ── Relative time ────────────────────────────────────────────────────────────
// "3 days ago" instead of a full date: a library line should tell the reader
// how recent something is, not force them to do the arithmetic.

const UNITS = [
  { unit: "year", ms: 365 * 24 * 60 * 60 * 1000 },
  { unit: "month", ms: 30 * 24 * 60 * 60 * 1000 },
  { unit: "week", ms: 7 * 24 * 60 * 60 * 1000 },
  { unit: "day", ms: 24 * 60 * 60 * 1000 },
  { unit: "hour", ms: 60 * 60 * 1000 },
  { unit: "minute", ms: 60 * 1000 },
];

/**
 * @param {number} timestamp  epoch milliseconds
 * @param {string} language   BCP-47 tag for the output
 * @param {number} [now]      reference point, defaults to Date.now()
 * @returns {string} e.g. "3 days ago", "just now"
 */
export function formatRelative(timestamp, language = "en", now = Date.now()) {
  const value = Number(timestamp);
  if (!Number.isFinite(value) || value <= 0) return "";
  const diff = value - now;
  const absolute = Math.abs(diff);

  let formatter;
  try {
    formatter = new Intl.RelativeTimeFormat(language, { numeric: "auto" });
  } catch {
    formatter = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  }

  if (absolute < 60 * 1000) return formatter.format(0, "minute");
  for (const { unit, ms } of UNITS) {
    if (absolute >= ms) {
      return formatter.format(Math.round(diff / ms), unit);
    }
  }
  return formatter.format(0, "minute");
}
