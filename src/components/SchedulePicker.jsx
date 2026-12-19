import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import i18n from "../i18n";
import { ChevronLeftIcon, ChevronRightIcon } from "./Icons";
import {
  MINUTE,
  STEP_MINUTES,
  addDays,
  atTime,
  clockOf,
  dayOffset,
  defaultStart,
  pad2,
  quickStarts,
  roundUpToStep,
  startOfDay,
  untilParts,
} from "../utils/scheduleTime.mjs";

const ITEM_H = 36;
const VISIBLE = 5;
const DAYS_SHOWN = 7;
const WEEKS_AHEAD = 3;

const HOURS = Array.from({ length: 24 }, (_, index) => pad2(index));
const MINUTES = Array.from({ length: 60 / STEP_MINUTES }, (_, index) =>
  pad2(index * STEP_MINUTES),
);

/** "in 2 h 15 min" for a start that is still ahead; empty once it has passed. */
export function untilLabel(t, ms, now = Date.now()) {
  if (ms <= now + MINUTE) return "";
  const until = untilParts(ms, now);
  if (until.days >= 1) return t("schedule.inDays", { count: until.days });
  if (until.hours >= 1) {
    return until.restMinutes
      ? t("schedule.inHoursMinutes", {
          hours: until.hours,
          minutes: until.restMinutes,
        })
      : t("schedule.inHours", { count: until.hours });
  }
  return t("schedule.inMinutes", { count: Math.max(1, until.minutes) });
}

/**
 * One column of the wheel. It scrolls natively, snaps to its items, and
 * reports the item that settles under the band; an index that arrives from
 * outside (a quick pick, another day) scrolls the column to it.
 */
function WheelColumn({ items, index, onIndex, label }) {
  const ref = useRef(null);
  const timer = useRef(null);
  const propIndex = useRef(index);
  propIndex.current = index;
  const [pos, setPos] = useState(index);

  useEffect(() => setPos(index), [index]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const target = index * ITEM_H;
    if (Math.abs(el.scrollTop - target) > 1) el.scrollTop = target;
  }, [index]);

  useEffect(() => () => clearTimeout(timer.current), []);

  const handleScroll = () => {
    const el = ref.current;
    if (!el) return;
    const next = Math.max(
      0,
      Math.min(items.length - 1, Math.round(el.scrollTop / ITEM_H)),
    );
    setPos(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (next !== propIndex.current) onIndex(next);
    }, 90);
  };

  const jump = (next) => {
    const clamped = Math.max(0, Math.min(items.length - 1, next));
    clearTimeout(timer.current);
    setPos(clamped);
    if (clamped !== propIndex.current) onIndex(clamped);
    if (ref.current) ref.current.scrollTop = clamped * ITEM_H;
  };

  const onKeyDown = (event) => {
    const step = {
      ArrowUp: -1,
      ArrowDown: 1,
      PageUp: -VISIBLE,
      PageDown: VISIBLE,
    }[event.key];
    if (step) {
      event.preventDefault();
      jump(index + step);
      return;
    }
    if (event.key === "Home") {
      event.preventDefault();
      jump(0);
    }
    if (event.key === "End") {
      event.preventDefault();
      jump(items.length - 1);
    }
  };

  return (
    <div
      className="dl-wheel__col"
      role="listbox"
      aria-label={label}
      tabIndex={0}
      ref={ref}
      onScroll={handleScroll}
      onKeyDown={onKeyDown}
    >
      {items.map((item, itemIndex) => (
        <button
          key={item}
          type="button"
          role="option"
          aria-selected={itemIndex === pos}
          tabIndex={-1}
          className={`dl-wheel__item${itemIndex === pos ? " dl-wheel__item--on" : ""}`}
          style={{ height: ITEM_H }}
          onClick={() => jump(itemIndex)}
        >
          {item}
        </button>
      ))}
    </div>
  );
}

/**
 * When a download starts: a day strip, a wheel of hours and minutes like the
 * one of an alarm clock, and the one-tap starts. It opens on an hour from
 * now and never hands back a time that has already passed.
 */
export default function SchedulePicker({
  initial,
  summary,
  confirmLabel,
  busy = false,
  onConfirm,
  onCancel,
  caretX = null,
  className = "",
}) {
  const { t } = useTranslation();
  const [value, setValue] = useState(() =>
    roundUpToStep(initial ?? defaultStart()),
  );
  const [week, setWeek] = useState(0);

  const day = startOfDay(value);
  const hour = new Date(value).getHours();
  const minute = new Date(value).getMinutes();
  const hourIndex = hour;
  const minuteIndex = Math.round(minute / STEP_MINUTES);
  const valid = value > Date.now() + MINUTE;

  const days = useMemo(() => {
    const today = startOfDay(Date.now());
    return Array.from({ length: DAYS_SHOWN }, (_, index) =>
      addDays(today, week * DAYS_SHOWN + index),
    );
  }, [week]);

  const quick = useMemo(() => quickStarts(Date.now()), [value]);

  const dateFormat = useMemo(
    () =>
      new Intl.DateTimeFormat(i18n.language, {
        weekday: "short",
        day: "numeric",
        month: "short",
      }),
    [i18n.language],
  );
  const weekdayFormat = useMemo(
    () => new Intl.DateTimeFormat(i18n.language, { weekday: "short" }),
    [i18n.language],
  );
  const monthFormat = useMemo(
    () => new Intl.DateTimeFormat(i18n.language, { month: "short" }),
    [i18n.language],
  );

  // A quick pick belongs to a day; once another day is chosen it says which
  // day it means instead of a word that only fits today.
  const dayWord = (ms) => {
    const dayOffsetValue = dayOffset(ms);
    if (dayOffsetValue === 0) return t("schedule.today");
    if (dayOffsetValue === 1) return t("schedule.tomorrow");
    return dateFormat.format(new Date(ms));
  };

  const offset = dayOffset(value);
  const dayText = dateFormat.format(new Date(value));
  const dayLabel =
    offset === 0
      ? `${t("schedule.today")} · ${dayText}`
      : offset === 1
        ? `${t("schedule.tomorrow")} · ${dayText}`
        : dayText;

  const untilText = valid ? untilLabel(t, value) : t("schedule.past");

  const setHour = (next) => setValue(atTime(day, next, minute));
  const setMinute = (next) => setValue(atTime(day, hour, next * STEP_MINUTES));
  const setDay = (nextDay) => setValue(atTime(nextDay, hour, minute));

  return (
    <div className={`dl-schedule ${className}`.trim()}>
      {caretX !== null && (
        <span
          className="dl-schedule__caret"
          style={{ left: `${Math.round(caretX)}px` }}
          aria-hidden="true"
        />
      )}
      <div className="dl-schedule__head">
        <div className="dl-schedule__heading">
          <div className="dl-schedule__title">{t("schedule.pickTime")}</div>
          {summary && <div className="dl-schedule__summary">{summary}</div>}
        </div>
        <div className="dl-schedule__readout">
          <span className="dl-schedule__clock">{clockOf(value)}</span>
          <span className="dl-schedule__day">{dayLabel}</span>
          <span
            className={`dl-schedule__hint${valid ? "" : " dl-schedule__hint--bad"}`}
          >
            {untilText}
          </span>
        </div>
      </div>

      <div className="dl-schedule__days">
        <button
          type="button"
          className="dl-schedule__week"
          disabled={week === 0}
          aria-label={t("schedule.previousWeek")}
          onClick={() => setWeek((current) => Math.max(0, current - 1))}
        >
          <ChevronLeftIcon size={16} />
        </button>
        <div className="dl-schedule__strip">
          {days.map((dayMs) => {
            const date = new Date(dayMs);
            const dayOffsetValue = dayOffset(dayMs);
            const weekday =
              dayOffsetValue === 0
                ? t("schedule.today")
                : weekdayFormat.format(date);
            const on = startOfDay(dayMs) === day;
            return (
              <button
                key={dayMs}
                type="button"
                className={`dl-schedule__daybtn${on ? " dl-schedule__daybtn--on" : ""}`}
                aria-pressed={on}
                onClick={() => setDay(dayMs)}
              >
                <span className="dl-schedule__weekday">{weekday}</span>
                <span className="dl-schedule__daynum">{date.getDate()}</span>
                <span className="dl-schedule__month">
                  {monthFormat.format(date)}
                </span>
              </button>
            );
          })}
        </div>
        <button
          type="button"
          className="dl-schedule__week"
          disabled={week >= WEEKS_AHEAD}
          aria-label={t("schedule.nextWeek")}
          onClick={() => setWeek((current) => Math.min(WEEKS_AHEAD, current + 1))}
        >
          <ChevronRightIcon size={16} />
        </button>
      </div>

      <div className="dl-schedule__body">
        <div className="dl-wheel-wrap">
          <div className="dl-wheel__captions" aria-hidden="true">
            <span>{t("schedule.hour")}</span>
            <span />
            <span>{t("schedule.minute")}</span>
          </div>
          <div
            className="dl-wheel"
            title={t("schedule.clock24")}
            style={{ "--wheel-item": `${ITEM_H}px` }}
          >
            <div className="dl-wheel__band" aria-hidden="true" />
            <WheelColumn
              items={HOURS}
              index={hourIndex}
              onIndex={setHour}
              label={t("schedule.hour")}
            />
            <span className="dl-wheel__colon" aria-hidden="true">
              :
            </span>
            <WheelColumn
              items={MINUTES}
              index={minuteIndex}
              onIndex={setMinute}
              label={t("schedule.minute")}
            />
          </div>
        </div>

        <div className="dl-schedule__quick">
          {quick.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`dl-schedule__chip${item.at === value ? " dl-schedule__chip--on" : ""}`}
              onClick={() => setValue(item.at)}
            >
              {dayOffset(item.at) === offset
                ? t(`schedule.${item.id}`)
                : dayWord(item.at)}
              <span className="dl-schedule__chip-time">{clockOf(item.at)}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="dl-schedule__foot">
        <button
          type="button"
          className="btn btn-ghost btn--sm"
          onClick={onCancel}
          disabled={busy}
        >
          {t("schedule.cancel")}
        </button>
        <button
          type="button"
          className="btn btn-primary btn--sm"
          onClick={() => onConfirm(value)}
          disabled={!valid || busy}
        >
          {confirmLabel || t("schedule.confirmFor", { time: clockOf(value) })}
        </button>
      </div>
    </div>
  );
}
