import { isLocalPlaybackUrl } from "./embedwaveSelection.mjs";

// One budget per selection or explicit retry. A fresh URL is still the same attempt.
export function createPlaybackRecovery() {
  let refreshed = false;
  let expiries = 0;
  let remaining = [];
  return {
    open(servers) {
      remaining = [...new Set(servers)].slice(1);
    },
    failed(error) {
      if (!refreshed && (error === "token-expired" || error === "no-config")) {
        refreshed = true;
        return "refresh";
      }
      return remaining.shift() ?? null;
    },
    expired(playerUrl, token) {
      if (!token || !isLocalPlaybackUrl(playerUrl)) return "ignore";
      if (new URL(playerUrl).searchParams.get("t") !== token) return "ignore";
      if (expiries >= 2) return "exhausted";
      expiries += 1;
      return "refresh";
    },
  };
}

export const EXPIRED = "__expired__";

// A navigation can leave executeJavaScript pending indefinitely. Keep an
// independent deadline and cancel the poll as soon as the selection changes.
export function waitForPlayerFile(
  read,
  { timeoutMs = 30000, intervalMs = 500, signal } = {},
) {
  return new Promise((resolve) => {
    let stopped = false;
    let poll;
    const stop = () => finish(null);
    const deadline = setTimeout(stop, timeoutMs);
    function finish(value) {
      stopped = true;
      clearTimeout(deadline);
      clearTimeout(poll);
      signal?.removeEventListener("abort", stop);
      resolve(value);
    }
    async function check() {
      let file;
      try {
        file = await read();
      } catch {
        // Guest navigation interrupted this read.
      }
      if (stopped) return;
      if (
        file === EXPIRED ||
        (typeof file === "string" && /^https?:\/\//i.test(file))
      ) {
        finish(file);
        return;
      }
      poll = setTimeout(check, intervalMs);
    }
    if (signal?.aborted) return stop();
    signal?.addEventListener("abort", stop, { once: true });
    check();
  });
}
