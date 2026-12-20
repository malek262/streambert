import { useCallback, useEffect, useRef, useState } from "react";
import i18n from "../i18n";
import { resolveWebviewStream } from "./arabicSourceFlow";
import { createPlaybackRecovery } from "./playbackRecovery.mjs";
import { sourceResolver } from "./playerSources.mjs";
import { storage } from "./storage";

export function usePlaybackRecovery({
  playing,
  playerSource,
  progressKey,
  dubMode,
  webviewRef,
  resolvedPlayerUrl,
  resolvedPlayerUrlRef,
  setResolvedPlayerUrl,
  resetPlayerState,
  setWebviewLoading,
  setUnhealthyHost,
  setResolveError,
  streamHeadersRef,
  setM3u8Url,
}) {
  const [pickNonce, setPickNonce] = useState(0);
  const recovery = useRef(null);
  const pendingPage = useRef(null);

  useEffect(() => {
    recovery.current = createPlaybackRecovery();
    pendingPage.current = null;
  }, [progressKey, playerSource, dubMode]);

  const restart = useCallback(() => {
    pendingPage.current = null;
    resetPlayerState();
    setUnhealthyHost(false);
    setWebviewLoading(true);
    setPickNonce((n) => n + 1);
  }, [resetPlayerState, setUnhealthyHost, setWebviewLoading]);

  const retryPlayback = useCallback(() => {
    recovery.current = createPlaybackRecovery();
    restart();
  }, [restart]);

  // Only the active local Arabic player can request a new stream. EmbedWave
  // handles retries in its own player and keeps its explicit provider choice.
  useEffect(() => {
    if (!playing || sourceResolver(playerSource) !== "arabic") return;
    return window.electron?.onArabicStreamExpired?.((event) => {
      const action = recovery.current.expired(
        resolvedPlayerUrlRef.current,
        event?.token,
      );
      if (action === "refresh") restart();
      if (action === "exhausted") {
        resetPlayerState();
        setResolveError(i18n.t("sources.streamRejected"));
      }
    });
  }, [
    playing,
    playerSource,
    resolvedPlayerUrlRef,
    restart,
    resetPlayerState,
    setResolveError,
  ]);

  const loadPage = useCallback(
    (url) => {
      pendingPage.current = url;
      resolvedPlayerUrlRef.current = url;
      setResolvedPlayerUrl(url);
    },
    [resolvedPlayerUrlRef, setResolvedPlayerUrl],
  );

  const openWebview = useCallback(
    (res) => {
      recovery.current.open(res.servers);
      loadPage(res.url);
    },
    [loadPage],
  );

  useEffect(() => {
    if (!playing || !resolvedPlayerUrl || pendingPage.current !== resolvedPlayerUrl)
      return;
    const guest = webviewRef.current;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(async () => {
      const res = await resolveWebviewStream(guest, {
        startTime: storage.get("dlTime_" + progressKey) || 0,
        signal,
      }).catch(() => ({ ok: false, error: "player-start" }));
      if (signal.aborted || pendingPage.current !== resolvedPlayerUrl) return;
      pendingPage.current = null;
      if (res.ok) {
        resolvedPlayerUrlRef.current = res.playerUrl;
        setResolvedPlayerUrl(res.playerUrl);
        streamHeadersRef.current = {
          url: res.streamUrl,
          headers: res.headers || {},
          followRedirects: res.followRedirects !== false,
        };
        setM3u8Url(res.streamUrl);
        return;
      }
      const next = recovery.current.failed(res.error);
      if (next === "refresh") return restart();
      if (next) return loadPage(next);
      setResolveError(
        i18n.t(
          res.error === "token-expired"
            ? "tv.errors.tokenExpired"
            : "tv.errors.webviewNoStream",
        ),
      );
    }, 1500);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [
    playing,
    progressKey,
    resolvedPlayerUrl,
    webviewRef,
    resolvedPlayerUrlRef,
    setResolvedPlayerUrl,
    setM3u8Url,
    setResolveError,
    streamHeadersRef,
    loadPage,
    restart,
  ]);

  return { pickNonce, setPickNonce, openWebview, retryPlayback };
}
