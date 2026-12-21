// What the current host can actually do.
//
// Desktop (Electron) exposes the full bridge, so every flag keeps its default.
// The Android TV host answers with the subset it implements; the value is
// injected before any app module is evaluated (see tv/main.jsx), so reading it
// at import time is safe.

const DEFAULTS = {
  tv: false,
  downloads: true,
  pip: true,
  updates: true,
  discord: true,
  windowChrome: true,
  localFiles: true,
  externalPlayer: true,
  scheduledBackup: true,
  // TV-only capabilities, off on desktop.
  guestFrames: false,
  mediaProxy: false,
};

function readBootCapabilities() {
  try {
    if (typeof window === "undefined") return null;
    const boot = window.__STREAMBERT_TV__ && window.__STREAMBERT_TV__.boot;
    return (boot && boot.capabilities) || null;
  } catch {
    return null;
  }
}

const boot = readBootCapabilities();

export const capabilities = Object.freeze({ ...DEFAULTS, ...(boot || {}) });

export const isTv = capabilities.tv === true;

export const hasCapability = (name) => capabilities[name] === true;
