// ── Shelf layout maths ───────────────────────────────────────────────────────
// Home shelves always show two completely filled rows: the column count is
// derived from the available width, and every row renders exactly
// columns × rows cards, so a shelf never ends with an orphan card.

export const SHELF_DEFAULTS = {
  minCard: 150,
  maxCard: 210,
  gap: 16,
  minColumns: 2,
  maxColumns: 10,
  rows: 2,
  // Ultra-wide windows cap the shelf width instead of stretching cards.
  maxWidth: 2200,
};

/**
 * @param {number} width  usable content width in px
 * @returns {{columns: number, cardWidth: number, gap: number}}
 */
export function measureColumns(width, options = {}) {
  const { minCard, maxCard, gap, minColumns, maxColumns, maxWidth } = {
    ...SHELF_DEFAULTS,
    ...options,
  };
  const usable = Math.max(0, Math.min(Number(width) || 0, maxWidth));
  let columns = Math.max(
    minColumns,
    Math.min(maxColumns, Math.floor((usable + gap) / (minCard + gap))),
  );
  let cardWidth = columns > 0 ? (usable - gap * (columns - 1)) / columns : usable;
  // Wide windows: grow the column count instead of stretching cards.
  while (cardWidth > maxCard && columns < maxColumns) {
    columns += 1;
    cardWidth = (usable - gap * (columns - 1)) / columns;
  }
  return { columns, cardWidth: Math.max(0, cardWidth), gap };
}

/** How many items a shelf shows for a given width. */
export function shelfCapacity(width, options = {}) {
  const { rows } = { ...SHELF_DEFAULTS, ...options };
  const { columns, cardWidth, gap } = measureColumns(width, options);
  return { columns, cardWidth, gap, rows, count: columns * rows };
}

/** Content width of the main column, used before a shelf is mounted. */
export function estimateContentWidth() {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return 1200;
  }
  const main = document.querySelector(".main");
  const mainWidth = main?.clientWidth || window.innerWidth;
  const padding = Math.min(48, Math.max(20, window.innerWidth * 0.035)) * 2;
  return Math.max(320, mainWidth - padding);
}
