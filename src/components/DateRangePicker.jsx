import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronLeftIcon, ChevronRightIcon } from "./Icons";
import { localDate } from "../utils/dates.mjs";
import { calendarMonth } from "../utils/visualControls.mjs";

const asDate = (value) => new Date(`${value}T12:00:00`);

export default function DateRangePicker({ from, to, onChange }) {
  const { t, i18n } = useTranslation();
  const locale = new Intl.Locale(i18n.resolvedLanguage || "en");
  const weekStart = (locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay % 7 || 0;
  const [edge, setEdge] = useState(null);
  const [cursor, setCursor] = useState(new Date());
  const month = cursor.getMonth();
  const year = cursor.getFullYear();
  const dates = [from, to];
  const today = localDate();
  const format = (options) =>
    new Intl.DateTimeFormat(locale, { calendar: "gregory", ...options });
  const monthName = format({ month: "long" });
  const weekday = format({ weekday: "short" });
  const dateLabel = format({ dateStyle: "medium" });
  const move = (y, m) => setCursor(new Date(y, m, 1));
  const select = (value) => {
    onChange(edge === 0 ? value : from, edge === 1 ? value : to);
    setEdge(null);
  };

  return (
    <>
      <div className="db-range-grid">
        {dates.map((value, index) => (
          <button
            type="button"
            className="date-end"
            key={index}
            aria-expanded={edge === index}
            onClick={() => {
              setEdge(index === edge ? null : index);
              setCursor(asDate(value || dates[1 - index] || today));
            }}
          >
            <span>{t(index ? "discover.builder.to" : "discover.builder.from")}</span>
            <strong>
              {value ? dateLabel.format(asDate(value)) : t("discover.builder.choose")}
            </strong>
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              aria-hidden="true"
            >
              <rect x="3" y="5" width="18" height="16" rx="3" />
              <path d="M7 3v4m10-4v4M3 10h18" />
            </svg>
          </button>
        ))}
      </div>
      {edge != null && (
        <div className="date-calendar">
          <div className="date-nav">
            <button
              type="button"
              aria-label={dateLabel.format(new Date(year, month - 1, 1))}
              disabled={year === 1800 && month === 0}
              onClick={() => move(year, month - 1)}
            >
              <ChevronLeftIcon size={16} />
            </button>
            <select
              className="db-select"
              aria-label={t("discover.month")}
              value={month}
              onChange={(e) => move(year, Number(e.target.value))}
            >
              {Array.from({ length: 12 }, (_, m) => (
                <option value={m} key={m}>
                  {monthName.format(new Date(year, m, 1))}
                </option>
              ))}
            </select>
            <select
              className="db-select"
              aria-label={t("discover.builder.year")}
              value={year}
              onChange={(e) => move(Number(e.target.value), month)}
            >
              {Array.from({ length: 301 }, (_, i) => (
                <option key={i}>{2100 - i}</option>
              ))}
            </select>
            <button
              type="button"
              aria-label={dateLabel.format(new Date(year, month + 1, 1))}
              disabled={year === 2100 && month === 11}
              onClick={() => move(year, month + 1)}
            >
              <ChevronRightIcon size={16} />
            </button>
          </div>
          <div className="date-grid">
            {Array.from({ length: 7 }, (_, i) => (
              <span key={i}>
                {weekday.format(new Date(2023, 0, 1 + weekStart + i))}
              </span>
            ))}
            {calendarMonth(year, month, weekStart).map((day, index) =>
              day ? (
                <button
                  type="button"
                  key={day}
                  aria-label={dateLabel.format(asDate(day))}
                  aria-current={day === today ? "date" : undefined}
                  aria-pressed={dates.includes(day)}
                  disabled={Boolean(edge ? from && day < from : to && day > to)}
                  className={from && to && day > from && day < to ? "in-range" : ""}
                  onClick={() => select(day)}
                >
                  {Number(day.slice(-2))}
                </button>
              ) : (
                <span key={`pad-${index}`} />
              ),
            )}
          </div>
          {dates[edge] && (
            <button type="button" className="db-link" onClick={() => select("")}>
              {t("discover.clearDate")}
            </button>
          )}
        </div>
      )}
    </>
  );
}
