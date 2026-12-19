/**
 * The time arithmetic of a scheduled download. A start is always a whole
 * five-minute step, and every label in the picker comes from the same
 * timestamp the main process is given.
 */

export const STEP_MINUTES = 5;
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export const pad2 = (value) => String(value).padStart(2, "0");

export const startOfDay = (ms) => {
  const date = new Date(ms);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
};

/** The clock time `hour:minute` on the calendar day of `dayMs`. */
export const atTime = (dayMs, hour, minute) => {
  const date = new Date(startOfDay(dayMs));
  date.setHours(hour, minute, 0, 0);
  return date.getTime();
};

export const addDays = (ms, days) => {
  const date = new Date(startOfDay(ms));
  date.setDate(date.getDate() + days);
  return date.getTime();
};

/** The next whole step at or after `ms`. */
export const roundUpToStep = (ms) =>
  Math.ceil(ms / (STEP_MINUTES * MINUTE)) * (STEP_MINUTES * MINUTE);

/** What a picker opens on: an hour from now, on a whole step. */
export const defaultStart = (now = Date.now()) => roundUpToStep(now + HOUR);

/** The same clock time a day later when `ms` is no longer ahead of `now`. */
export const intoFuture = (ms, now = Date.now()) =>
  ms > now + MINUTE ? ms : atTime(addDays(ms, 1), new Date(ms).getHours(), new Date(ms).getMinutes());

const dayNumber = (ms) => {
  const date = new Date(ms);
  return Math.round(
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY,
  );
};

/** How many calendar days `ms` lies from `now`: 0 today, 1 tomorrow. */
export const dayOffset = (ms, now = Date.now()) =>
  dayNumber(ms) - dayNumber(now);

export const clockOf = (ms) => {
  const date = new Date(ms);
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
};

/** How long until `ms`, split into the parts a label needs. */
export const untilParts = (ms, now = Date.now()) => {
  const minutes = Math.max(0, Math.round((ms - now) / MINUTE));
  return {
    minutes,
    hours: Math.floor(minutes / 60),
    restMinutes: minutes % 60,
    days: Math.floor(minutes / (24 * 60)),
  };
};

/** The one-tap starts that are still ahead of `now`. */
export const quickStarts = (now = Date.now()) => {
  const today = startOfDay(now);
  return [
    { id: "inOneHour", at: roundUpToStep(now + HOUR) },
    { id: "inThreeHours", at: roundUpToStep(now + 3 * HOUR) },
    { id: "tonight", at: atTime(today, 23, 0) },
    { id: "tomorrowMorning", at: atTime(addDays(today, 1), 9, 0) },
  ].filter((item) => item.at > now + MINUTE);
};
