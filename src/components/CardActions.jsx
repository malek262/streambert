import { useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";

// The grid uses paint containment and cards transform on hover. A viewport
// menu must be outside both containing blocks, including in horizontal rails.
export default function CardActions({ anchor, label, close, children }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const menu = ref.current;
    const { trigger, point, keyboard } = anchor;
    let timer;
    const dismiss = () => close(null);
    const position = () => {
      const rect = trigger.getBoundingClientRect();
      const x = point?.x ?? rect.right;
      const top = point?.y ?? rect.top;
      const bottom = point?.y ?? rect.bottom;
      const left = point ? x : x - menu.offsetWidth;
      const below = bottom + 5;
      const y =
        below + menu.offsetHeight <= innerHeight - 8
          ? below
          : top - menu.offsetHeight - 5;
      menu.style.left = `${Math.max(8, Math.min(left, innerWidth - menu.offsetWidth - 8))}px`;
      menu.style.top = `${Math.max(8, Math.min(y, innerHeight - menu.offsetHeight - 8))}px`;
    };
    const inside = (target) => menu.contains(target) || trigger.contains(target);
    const outside = (event) => {
      if (!inside(event.target)) dismiss();
    };
    const move = (event) => {
      if (event.pointerType === "touch") return;
      if (inside(event.target)) {
        clearTimeout(timer);
        timer = null;
      } else if (!timer) timer = setTimeout(dismiss, 190);
    };
    const keydown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        dismiss();
        trigger.focus({ preventScroll: true });
      }
      if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
      event.preventDefault();
      const buttons = [...menu.querySelectorAll('[role="menuitem"]')];
      const index = buttons.indexOf(document.activeElement);
      const delta = event.key === "ArrowDown" ? 1 : -1;
      buttons[(index + delta + buttons.length) % buttons.length]?.focus();
    };
    const scroll = (event) => {
      if (!menu.contains(event.target)) dismiss();
    };
    window.dispatchEvent(new Event("streambert:card-menu"));
    position();
    if (keyboard) menu.querySelector("button")?.focus({ preventScroll: true });
    const observer = new ResizeObserver(position);
    observer.observe(menu);
    const listeners = {
      "streambert:card-menu": dismiss,
      pointerdown: outside,
      contextmenu: outside,
      pointermove: move,
      focusin: outside,
      keydown,
      scroll,
      resize: dismiss,
    };
    for (const [name, handler] of Object.entries(listeners))
      window.addEventListener(name, handler, true);
    window.addEventListener("blur", dismiss);
    document.documentElement.addEventListener("mouseleave", dismiss);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      for (const [name, handler] of Object.entries(listeners))
        window.removeEventListener(name, handler, true);
      window.removeEventListener("blur", dismiss);
      document.documentElement.removeEventListener("mouseleave", dismiss);
    };
  }, [anchor, close]);

  return createPortal(
    <div
      ref={ref}
      className="context-menu card-actions"
      role="menu"
      aria-label={label}
      onClick={(event) => event.stopPropagation()}
    >
      {children}
    </div>,
    document.body,
  );
}
