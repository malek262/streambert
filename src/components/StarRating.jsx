/**
 * Five stars filled to `value / max`, plus the numeric value.
 * Used on cards (IMDb) and on detail pages.
 */
export default function StarRating({
  value,
  max = 10,
  size = 11,
  showValue = true,
  className = "",
}) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return null;
  const ratio = Math.max(0, Math.min(1, number / max));
  const stars = "★★★★★";

  return (
    <span
      className={`star-rating ${className}`.trim()}
      title={`${number.toFixed(1)} / ${max}`}
    >
      <span
        className="star-rating__stars"
        style={{ fontSize: size }}
        aria-hidden="true"
      >
        <span className="star-rating__base">{stars}</span>
        <span
          className="star-rating__fill"
          style={{ clipPath: `inset(0 ${(100 - ratio * 100).toFixed(1)}% 0 0)` }}
        >
          {stars}
        </span>
      </span>
      {showValue && (
        <span className="star-rating__value" style={{ fontSize: size + 1 }}>
          {number.toFixed(1)}
        </span>
      )}
    </span>
  );
}
