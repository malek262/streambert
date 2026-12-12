// ── Skip controls for a player guest ─────────────────────────────────────────
// Injected into the guest's document: an on-screen −15s / +15s pair and the
// keyboard shortcuts every player in the app answers to (Space toggles
// playback, ← / → jump ten seconds). The script guards itself, so injecting it
// again after a navigation inside the guest is harmless.
//
// The app's own player page (src/ipc/playerPage.js) already has these
// shortcuts, so a guest that is that page must not receive this script: the
// keys would be handled twice.

/** The guest-side script: UI + keyboard. */
export const SKIP_CONTROLS_JS = `
(function() {
  if (window.__skipControlsInjected) return;
  var style = document.createElement('style');
  style.innerHTML =
    '*:focus, *:focus-visible {' +
    'outline: none !important;' +
    'box-shadow: none !important;' +
    '}' +
    'video:focus, video:focus-visible {' +
    'outline: none !important;' +
    'box-shadow: none !important;' +
    '}';
  document.head.appendChild(style);
  window.__skipControlsInjected = true;

  var BACK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="width:26px;height:26px"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 .49-4.53"/><text x="13.5" y="15.5" text-anchor="middle" font-size="6.5" fill="currentColor" stroke="none" font-weight="800" font-family="system-ui,sans-serif">15</text></svg>';
  var FWD_SVG  = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="width:26px;height:26px"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-.49-4.53"/><text x="10.5" y="15.5" text-anchor="middle" font-size="6.5" fill="currentColor" stroke="none" font-weight="800" font-family="system-ui,sans-serif">15</text></svg>';

  var wrap = document.createElement('div');
  wrap.id = '__skip-ui';
  wrap.style.cssText = [
    'position:fixed',
    'top:0','left:0','right:0','bottom:0',
    'pointer-events:none',
    'z-index:2147483647',
    'opacity:0',
    'transition:opacity 0.25s ease',
  ].join(';');

  function makeBtn(seconds, svg, label, side) {
    var btn = document.createElement('button');
    btn.innerHTML = svg + '<span style="font-size:11px;font-family:system-ui,sans-serif">' + label + '</span>';
    btn.setAttribute('tabindex', '-1');
    btn.title = label;
    btn.style.cssText = [
      'pointer-events:auto',
      'background:rgba(0,0,0,0.72)',
      'border:1px solid rgba(255,255,255,0.18)',
      'border-radius:8px',
      'color:white',
      'cursor:pointer',
      'padding:10px 18px',
      'display:flex',
      'align-items:center',
      'gap:7px',
      'backdrop-filter:blur(6px)',
      '-webkit-backdrop-filter:blur(6px)',
      'transition:background 0.15s',
      'font-size:12px',
    ].join(';');
    btn.style.position = 'absolute';
    btn.style.top = '50%';
    btn.style.transform = 'translateY(-50%)';

    if (side === 'left') {
      btn.style.left = '24px';
    } else {
      btn.style.right = '24px';
    }
    btn.onmouseenter = function() { btn.style.background = 'rgba(229,9,20,0.85)'; btn.style.borderColor = '#e5091466'; };
    btn.onmouseleave = function() { btn.style.background = 'rgba(0,0,0,0.72)'; btn.style.borderColor = 'rgba(255,255,255,0.18)'; };
    btn.onclick = function(e) {
      e.stopPropagation();
      var v = document.querySelector('video');
      if (v) v.currentTime = Math.max(0, Math.min(v.duration || 0, v.currentTime + seconds));
      show();
    };
    return btn;
  }

  wrap.appendChild(makeBtn(-15, BACK_SVG, '−15s', 'left'));
  wrap.appendChild(makeBtn(15,  FWD_SVG,  '+15s', 'right'));
  document.documentElement.appendChild(wrap);

  var idleTimer;
  function show() {
    wrap.style.opacity = '1';
    clearTimeout(idleTimer);
    idleTimer = setTimeout(function() { wrap.style.opacity = '0'; }, 2500);
  }
  document.addEventListener('mousemove', show, true);
  document.addEventListener('keydown', function(e) {
    const active = document.activeElement;

    // Keine Shortcuts wenn User tippt
    if (
      active &&
      active.matches('input, textarea, [contenteditable="true"]')
    ) {
      return;
    }

    // Key repeat blockieren (wenn Taste gehalten wird)
    if (e.repeat) return;

    const v = document.querySelector('video');
    if (!v) return;

    // Throttle (max 1 Aktion alle 250ms)
    const now = Date.now();
    if (window.__skipKeyCooldown && now < window.__skipKeyCooldown) return;
    window.__skipKeyCooldown = now + 250;

    if (e.code === 'Space') {
      e.preventDefault(); // verhindert Scrollen
      if (v.paused) v.play();
      else v.pause();
      show();
    }

    if (e.key === 'ArrowLeft') {
      v.currentTime = Math.max(0, v.currentTime - 10);
      show();
    }

    if (e.key === 'ArrowRight') {
      v.currentTime = Math.min(v.duration || 0, v.currentTime + 10);
      show();
    }
  }, true);
})();
`;

/** Removes what the script above added. */
export const REMOVE_SKIP_CONTROLS_JS = `
(() => {
  const el = document.getElementById('__skip-ui');
  if (el) el.remove();
  window.__skipControlsInjected = false;
})()
`;

/**
 * The same shortcuts for a host page: they must work when the guest is not the
 * focused frame (after a click on the app's own UI, for example). The guest
 * handles the keys itself while it has focus, so a key is never acted on twice.
 * @param {{key: string, repeat?: boolean, metaKey?: boolean, ctrlKey?: boolean,
 *          altKey?: boolean, preventDefault?: () => void}} event
 * @returns {"play-pause"|"back"|"forward"|null} what the key means, or null
 */
export function skipKeyAction(event) {
  if (!event || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return null;
  if (event.key === " " || event.key === "Spacebar") return "play-pause";
  if (event.key === "ArrowLeft") return "back";
  if (event.key === "ArrowRight") return "forward";
  return null;
}

/** True when the key belongs to a control the viewer is typing in or using. */
export function isInteractiveTarget(target) {
  try {
    return !!target?.matches?.(
      'input, textarea, select, [contenteditable="true"], button, a, [role="button"]',
    );
  } catch {
    return false;
  }
}
