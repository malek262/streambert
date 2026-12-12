// ── Options for the app-owned player page ────────────────────────────────────
// The local player is a page of the app, so its wording follows the app
// language, its accent is the one picked in Settings, and its labels are
// translated here (the page itself has no i18n). Kept apart from the resolver
// flow so the HiAnime path, which starts its own player server, uses the same
// values.
import i18n from "../i18n";
import { storage, STORAGE_KEYS } from "./storage";
import { ACCENT_PRESETS } from "./appearance";

export const PLAYER_LABEL_KEYS = [
  "loading",
  "buffering",
  "error",
  "retry",
  "play",
  "pause",
  "mute",
  "unmute",
  "fullscreen",
  "exitFullscreen",
  "quality",
  "auto",
  "seek",
  "volume",
  "subtitles",
  "off",
  "textSize",
];

/** @returns {{accent: string, language: string, labels: Record<string, string>}} */
export function playerPageOptions() {
  const preset =
    ACCENT_PRESETS.find(
      (entry) => entry.id === storage.get(STORAGE_KEYS.ACCENT_COLOR),
    ) ?? ACCENT_PRESETS[0];
  const labels = {};
  for (const key of PLAYER_LABEL_KEYS) labels[key] = i18n.t(`playerPage.${key}`);
  return { accent: preset.color, language: i18n.language, labels };
}
