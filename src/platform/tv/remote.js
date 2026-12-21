// Remote input for Android TV.
//
// The TV remote produces the same DOM keys a keyboard does, so the existing
// geometry-based navigation (gamepadSpatialNav.js) drives the UI unchanged:
// arrows move the virtual focus, OK activates it, Back dismisses the innermost
// overlay and then navigates back. The shell owns the keys unless the focus is
// on a guest frame, where the native cursor takes over so the provider's own
// page can be operated without a mouse.

import { callNativeSafe } from "./bridge.js";
import * as guest from "./guest.js";
import {
  clearGamepadFocus,
  confirmGamepadFocus,
  dismissActiveOverlay,
  ensureInitialFocus,
  getGamepadFocus,
  isFocusCandidate,
  moveGamepadFocus,
  setGamepadFocus,
} from "../../utils/gamepadSpatialNav.js";

const GUEST_SELECTOR = 'iframe[data-tv-guest="1"]';

let installed = false;
let backHandler = null;
let searchHandler = null;

function isTypingTarget(target) {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return target.isContentEditable === true;
}

function focusedGuest() {
  const focused = getGamepadFocus();
  if (focused && focused.matches?.(GUEST_SELECTOR)) return focused;
  const active = document.activeElement;
  if (active && active.matches?.(GUEST_SELECTOR)) return active;
  return null;
}

function setGuestCursor(active) {
  callNativeSafe("cursor.enable", { enabled: !!active });
}

function handleGuestKey(frame, event) {
  const session = frame.__streambertSession || null;
  const id = session?.id ?? null;
  switch (event.key) {
    case "ArrowUp":
      callNativeSafe("cursor.move", { dx: 0, dy: -1 });
      break;
    case "ArrowDown":
      callNativeSafe("cursor.move", { dx: 0, dy: 1 });
      break;
    case "ArrowLeft":
      callNativeSafe("cursor.move", { dx: -1, dy: 0 });
      break;
    case "ArrowRight":
      callNativeSafe("cursor.move", { dx: 1, dy: 0 });
      break;
    case "Enter":
    case "NumpadEnter":
    case " ":
    case "Select":
      callNativeSafe("cursor.click", {});
      break;
    case "Escape":
    case "GoBack":
      setGuestCursor(false);
      clearGamepadFocus();
      return false;
    default:
      return false;
  }
  if (id != null) guest.getSession(id);
  return true;
}

/**
 * A text field keeps the browser's own focus while it is being typed into,
 * and the browser moves that focus when the field gives it up. The remote
 * has to start from wherever the focus really is, not from the top-left
 * element.
 */
function syncFromDom() {
  const active = document.activeElement;
  if (active && active !== getGamepadFocus() && isFocusCandidate(active)) {
    setGamepadFocus(active, { scroll: false });
    return true;
  }
  return false;
}

function onKeyDown(event) {
  if (event.defaultPrevented) return;
  if (isTypingTarget(event.target)) {
    if (event.key === "Escape") {
      // Leave the field so the remote drives the UI again.
      event.target.blur?.();
      event.preventDefault();
    }
    return;
  }

  const frame = focusedGuest();
  if (frame) {
    if (handleGuestKey(frame, event)) {
      event.preventDefault();
      event.stopPropagation();
    }
    return;
  }

  switch (event.key) {
    case "ArrowUp":
    case "ArrowDown":
    case "ArrowLeft":
    case "ArrowRight":
      if (!syncFromDom()) ensureInitialFocus();
      moveGamepadFocus(event.key.replace("Arrow", "").toLowerCase());
      event.preventDefault();
      break;
    case "Enter":
    case "NumpadEnter":
    case " ":
    case "Select":
      if (!syncFromDom()) ensureInitialFocus();
      if (confirmGamepadFocus()) event.preventDefault();
      break;
    case "Escape":
    case "GoBack":
      if (handleBack()) event.preventDefault();
      break;
    case "MediaPlayPause":
    case "MediaPlay":
    case "MediaPause":
    case "MediaStop":
    case "MediaTrackNext":
    case "MediaTrackPrevious":
    case "MediaFastForward":
    case "MediaRewind": {
      const session = guest.getSession(null);
      if (session) {
        guest.command(session.id, event.key);
        event.preventDefault();
      }
      break;
    }
    default:
      break;
  }
}

/**
 * Back: close the innermost overlay, then let the app navigate, then leave the
 * app. Returns false when nothing in the page handled it.
 */
export function handleBack() {
  if (focusedGuest()) {
    setGuestCursor(false);
    clearGamepadFocus();
    return true;
  }
  if (dismissActiveOverlay()) return true;
  if (typeof backHandler === "function") return backHandler() !== false;
  return false;
}

export function installRemoteInput({ onBack, onSearch } = {}) {
  if (installed || typeof window === "undefined") return;
  installed = true;
  backHandler = onBack || null;
  searchHandler = onSearch || null;

  // Capture phase: the shell decides before a page handler can move focus too.
  window.addEventListener("keydown", onKeyDown, true);

  // Native asks the page first whether Back was handled.
  const host = window.__STREAMBERT_TV__;
  if (host) {
    host.onBackKey = () => handleBack();
    host.onSearchKey = () => {
      if (typeof searchHandler === "function") searchHandler();
    };
  }

  // Keep the native cursor in step with the focus.
  document.addEventListener("focusin", () => {
    setGuestCursor(!!focusedGuest());
  });
}

/** True while the shell is driving a guest page with the native cursor. */
export function isGuestCursorActive() {
  return !!focusedGuest();
}
