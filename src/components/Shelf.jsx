import { useEffect, useMemo, useRef, useState } from "react";
import { measureColumns, SHELF_DEFAULTS } from "../utils/shelfLayout.mjs";
import ShelfHeader from "./ShelfHeader";

/**
 * A home shelf: a header plus two completely filled rows of cards.
 * The column count follows the measured width, so the last row is never left
 * with a single orphan card.
 */
export default function Shelf({
  title,
  titleHighlight,
  items = [],
  renderItem,
  onViewAll,
  rows = SHELF_DEFAULTS.rows,
  loading = false,
  emptyMessage = null,
}) {
  const containerRef = useRef(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return undefined;
    const update = () => setWidth(element.clientWidth);
    update();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", update);
      return () => window.removeEventListener("resize", update);
    }
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const { columns, gap } = useMemo(
    () => measureColumns(width || 1200),
    [width],
  );

  const visible = useMemo(
    () => items.slice(0, columns * rows),
    [items, columns, rows],
  );

  const gridStyle = {
    gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
    gap: `${gap}px`,
  };

  if (loading && !items.length) {
    return (
      <div className="section shelf">
        <ShelfHeader title={title} onViewAll={onViewAll} />
        <div className="shelf-rows" ref={containerRef} style={gridStyle}>
          {Array.from({ length: columns * rows }, (_, index) => (
            <div className="shelf-skeleton" key={index} />
          ))}
        </div>
      </div>
    );
  }

  if (!items.length) {
    return emptyMessage ? (
      <div className="section">
        <ShelfHeader title={title} onViewAll={onViewAll} />
        <div className="shelf-empty">{emptyMessage}</div>
      </div>
    ) : null;
  }

  return (
    <div className="section shelf">
      <ShelfHeader title={title} onViewAll={onViewAll}>
        {titleHighlight ? (
          <>
            {title}&nbsp;
            <span style={{ color: "var(--red)" }}>{titleHighlight}</span>
          </>
        ) : (
          title
        )}
      </ShelfHeader>
      <div className="shelf-rows" ref={containerRef} style={gridStyle}>
        {visible.map((item, index) => renderItem(item, index))}
      </div>
    </div>
  );
}
