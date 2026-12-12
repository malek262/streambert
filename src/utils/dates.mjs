// ── Dates ────────────────────────────────────────────────────────────────────
// Release dates are plain "YYYY-MM-DD" strings. `new Date("2026-12-06")` is
// parsed as UTC midnight, so comparing it against a local midnight makes a
// title released today look unreleased in every timezone east of UTC. All
// comparisons here are string comparisons against the user's local date.

const pad = (value) => String(value).padStart(2, "0");

/** Local "YYYY-MM-DD" for a date (defaults to now). */
export function localDate(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Local "YYYY-MM-DD" `days` before `from` (negative values look ahead). */
export function localDaysAgo(days, from = new Date()) {
  return localDate(
    new Date(from.getFullYear(), from.getMonth(), from.getDate() - days),
  );
}

/** True when a date string lies after the local today. */
export function isFutureDate(value) {
  const raw = String(value ?? "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
  return raw > localDate();
}

/** True when a TMDB-shaped item has not been released yet. */
export function isUnreleasedItem(item) {
  return isFutureDate(item?.release_date || item?.first_air_date);
}
