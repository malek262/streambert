import { useEffect, useLayoutEffect, useRef, useState } from "react";

/**
 * Places a popover under its trigger, or over it when there is no room under
 * it, and keeps it inside the window. A click outside, Escape, a scroll or a
 * resize closes it. Returns the refs to put on the trigger and on the popover,
 * and the position to give the popover.
 */
export default function useAnchoredPopover(open, onClose) {
  const triggerRef = useRef(null);
  const panelRef = useRef(null);
  const openedAt = useRef(0);
  const [position, setPosition] = useState(null);

  useLayoutEffect(() => {
    if (!open) {
      setPosition(null);
      return;
    }
    const trigger = triggerRef.current;
    const panel = panelRef.current;
    if (!trigger || !panel) return;
    const from = trigger.getBoundingClientRect();
    const width = panel.offsetWidth;
    const height = panel.offsetHeight;
    const margin = 16;
    const gap = 10;

    let top = from.bottom + gap;
    let up = false;
    if (top + height > window.innerHeight - margin) {
      const over = from.top - gap - height;
      if (over >= margin) {
        top = over;
        up = true;
      } else {
        top = Math.max(margin, window.innerHeight - height - margin);
      }
    }
    // A menu hangs from the left edge of its button; when there is no room
    // on that side it hangs from the right edge instead.
    const left =
      from.left + width <= window.innerWidth - margin
        ? from.left
        : Math.max(margin, from.right - width);
    const middle = from.left + from.width / 2 - left;
    openedAt.current = Date.now();
    setPosition({
      top,
      left,
      up,
      caretX: Math.max(24, Math.min(width - 24, middle)),
    });
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const close = () => onClose?.();
    const onDown = (event) => {
      if (
        panelRef.current?.contains(event.target) ||
        triggerRef.current?.contains(event.target)
      ) {
        return;
      }
      close();
    };
    const onKey = (event) => {
      if (event.key === "Escape") close();
    };
    // A scroll inside the popover (the wheel of a time) is not a reason to
    // close it; a scroll of the page behind it is.
    const onScroll = (event) => {
      if (Date.now() - openedAt.current < 250) return;
      if (
        panelRef.current?.contains(event.target) ||
        triggerRef.current?.contains(event.target)
      ) {
        return;
      }
      close();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", close);
    };
  }, [open, onClose]);

  return { triggerRef, panelRef, position };
}
