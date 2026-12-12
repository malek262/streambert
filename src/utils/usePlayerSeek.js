// ── Resume + skip for embed players ─────────────────────────────────────────
// Progress was recorded every 5 s but never applied: the resume position only
// reached the async resolvers (HiAnime / Arabic), so Continue Watching could
// not resume on the default source or any embed provider.
//
// This hook seeks the provider's own <video> through the main process (which
// can reach nested cross-origin frames), once per key, and exposes the same
// seek for the ±90 s skip controls.

import { useCallback, useEffect, useRef, useState } from "react";
import { storage } from "./storage";
import { sourceSupportsSeekCommands } from "./playerSources.mjs";
import i18n from "../i18n";

const RESUME_MIN_SECONDS = 30;
const RESUME_ATTEMPTS = 16;
const RESUME_DELAY_MS = 4000;
const RETRY_MS = 1500;

export function formatClock(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (value) => String(value).padStart(2, "0");
  return hours > 0
    ? `${hours}:${pad(minutes)}:${pad(secs)}`
    : `${minutes}:${pad(secs)}`;
}

/**
 * @param {object} options
 * @param {boolean} options.playing
 * @param {string|null} options.progressKey
 * @param {boolean} options.isAsync  async sources already receive `startTime`
 * @param {object} options.webviewRef
 * @param {object} [options.pipWebContentsIdRef]
 * @returns {{seek: Function, toast: string|null}}
 */
export default function usePlayerSeek({
  playing,
  progressKey,
  isAsync,
  playerSource,
  webviewRef,
  pipWebContentsIdRef,
}) {
  const [toast, setToast] = useState(null);
  const toastTimer = useRef(null);
  const resumedKeyRef = useRef(null);

  const seek = useCallback(
    async (seconds, { relative = false } = {}) => {
      const wv = webviewRef?.current;
      const pipId = pipWebContentsIdRef?.current;
      const id = pipId != null ? pipId : wv?.getWebContentsId?.() ?? null;

      // Providers with a documented command API (BingeAPI) are asked directly:
      // their own player handles the seek, including inside nested frames.
      if (playerSource && sourceSupportsSeekCommands(playerSource) && wv) {
        try {
          const target = relative ? `__CURRENT__ + ${Number(seconds) || 0}` : `${Number(seconds) || 0}`;
          await wv.executeJavaScript(`
            (() => {
              const v = document.querySelector('video');
              const current = v ? Number(v.currentTime) || 0 : 0;
              const value = ${target.replace("__CURRENT__", "current")};
              window.postMessage(
                { source: "bingeapi_player_command", command: "seek", value },
                "*",
              );
              return value;
            })()
          `);
        } catch {
          // the frame walk below is the fallback
        }
        // The command is best effort: a player that ignores it (or that only
        // accepts messages from its parent) must still end up at the target, so
        // the frame walk runs as well. Both seek to the same position.
      }

      if (id != null && window.electron?.seekVideoProgress) {
        try {
          return await window.electron.seekVideoProgress({
            webContentsId: id,
            seconds,
            relative,
          });
        } catch {
          return { ok: false };
        }
      }
      if (!wv) return { ok: false };
      try {
        return await wv.executeJavaScript(`
          (() => {
            const v = document.querySelector('video');
            if (!v || !v.duration || !isFinite(v.duration)) return { ok: false };
            const current = Number(v.currentTime) || 0;
            let target = ${relative ? "current" : "0"} + ${Number(seconds) || 0};
            target = Math.max(0, Math.min(v.duration - 1, target));
            if (Math.abs(current - target) < 1) return { ok: true, currentTime: current, skipped: true };
            v.currentTime = target;
            return { ok: true, currentTime: target };
          })()
        `);
      } catch {
        return { ok: false };
      }
    },
    [webviewRef, pipWebContentsIdRef, playerSource],
  );

  useEffect(() => {
    if (!playing || !progressKey || isAsync) return undefined;
    // Switching source remounts the guest and restarts the video at 0, so the
    // resume has to be applied again for the new source.
    const attemptKey = `${progressKey}|${playerSource || ""}`;
    if (resumedKeyRef.current === attemptKey) return undefined;
    const resumeAt = Number(storage.get("dlTime_" + progressKey)) || 0;
    if (resumeAt < RESUME_MIN_SECONDS) return undefined;
    resumedKeyRef.current = attemptKey;

    let cancelled = false;
    let attempts = 0;
    let timer = null;

    const attempt = async () => {
      if (cancelled) return;
      attempts += 1;
      const result = await seek(resumeAt);
      if (cancelled) return;
      if (result?.ok && !result.skipped) {
        setToast(i18n.t("player.resumedAt", { time: formatClock(resumeAt) }));
        toastTimer.current = setTimeout(() => setToast(null), 4000);
        return;
      }
      if (result?.ok) return; // already at the right position
      if (attempts < RESUME_ATTEMPTS) timer = setTimeout(attempt, RETRY_MS);
    };

    timer = setTimeout(attempt, RESUME_DELAY_MS);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      if (toastTimer.current) clearTimeout(toastTimer.current);
    };
  }, [playing, progressKey, isAsync, playerSource, seek]);

  return { seek, toast };
}
