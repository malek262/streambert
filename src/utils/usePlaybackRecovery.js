import { useCallback, useEffect, useRef, useState } from "react";
import i18n from "../i18n";
import { normalizeServers, resolveArabicServerFlow, resolveWebviewStream } from "./arabicSourceFlow";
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
  resolveError,
  streamHeadersRef,
  setM3u8Url,
}) {
  const [pickNonce, setPickNonce] = useState(0);
  const recovery = useRef(null);
  const pendingPage = useRef(null);
  const [selection, setSelection] = useState(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const selectionRef = useRef(null);
  const refreshSelectedServerRef = useRef(null);
  selectionRef.current = selection;

  useEffect(() => {
    recovery.current = createPlaybackRecovery();
    pendingPage.current = null;
    setSelection(null);
    setPickerOpen(false);
  }, [playing, progressKey, playerSource, dubMode]);

  const restart = useCallback(() => {
    pendingPage.current = null;
    setSelection(null);
    setPickerOpen(false);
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
      if (action === "refresh") {
        Promise.resolve(refreshSelectedServerRef.current?.())
          .then(ok => { if (!ok) restart(); })
          .catch(restart);
      }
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
      // The recovery rotates through the player URLs that are *not* playing;
      // the picker shows the same list with the names the provider gave them.
      // The playing one goes first because `open` drops the head of the list,
      // and it is not necessarily the page's first server.
      const others = normalizeServers(res)
        .map((server) => server.url)
        .filter((url) => url && url !== res.url);
      recovery.current.open([res.url, ...others]);
      loadPage(res.url);
    },
    [loadPage],
  );

  /**
   * A server the viewer picked: the current recovery budget belongs to the
   * previous choice, and a full restart would resolve the title again.
   */
  const switchPlayer = useCallback((res) => {
    recovery.current = createPlaybackRecovery();
    pendingPage.current = null;
    setPickerOpen(false);
    setSelection(res);
    setResolveError(null);
    setWebviewLoading(true);
    resolvedPlayerUrlRef.current = res.playerUrl;
    setResolvedPlayerUrl(res.playerUrl);
    streamHeadersRef.current = {
      url: res.streamUrl,
      headers: res.headers || {},
      followRedirects: res.followRedirects !== false,
    };
    setM3u8Url(res.streamUrl);
  }, [resolvedPlayerUrlRef, setResolvedPlayerUrl, setM3u8Url, setResolveError, setWebviewLoading, streamHeadersRef]);

  const refreshServerList = useCallback(async () => {
    const selected = selectionRef.current;
    if (!selected?.sourceId || !selected.pageUrl) return [];
    try {
      const result = await window.electron?.listArabicServers?.({
        sourceId: selected.sourceId, url: selected.pageUrl,
      });
      if (!result?.ok || selectionRef.current !== selected) return [];
      const active = result.servers?.find(item => item.label === selected.serverLabel);
      const next = { ...selected, servers: result.servers || [], serverId: active?.id ?? null };
      setSelection(next);
      return next.servers;
    } catch {
      return [];
    }
  }, [setSelection]);

  const refreshSelectedServer = useCallback(async () => {
    const selected = selectionRef.current;
    if (!selected?.sourceId || !selected.pageUrl || selected.serverId == null) return false;
    const current = () => playing && selectionRef.current === selected;
    const result = await resolveArabicServerFlow(
      { sourceId: selected.sourceId, url: selected.pageUrl, serverId: selected.serverId },
      { startTime: storage.get("dlTime_" + progressKey) || 0, isCurrent: current },
    );
    if (!current() || !result.ok) return false;
    if (result.kind === "webview") {
      setSelection(result);
      recovery.current = createPlaybackRecovery();
      loadPage(result.url);
    } else switchPlayer(result);
    return true;
  }, [playing, progressKey, loadPage, setSelection, switchPlayer]);
  refreshSelectedServerRef.current = refreshSelectedServer;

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
        pageUrl: selection?.pageUrl,
      }).catch(() => ({ ok: false, error: "player-start" }));
      if (signal.aborted || pendingPage.current !== resolvedPlayerUrl) return;
      pendingPage.current = null;
      if (res.ok) {
        setSelection(previous => {
          const active = previous?.servers?.find(row => row.url === resolvedPlayerUrl);
          return active ? { ...previous, serverId: active.id, serverLabel: active.label } : previous;
        });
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
    selection,
  ]);

  const canPick = playing && selection?.sourceId === playerSource &&
    selection?.servers?.length > 1 && selection.pageUrl && resolvedPlayerUrl && !pendingPage.current && !resolveError;
  const serverPicker = canPick ? {
    selection, progressKey, onReady: switchPlayer, onRefresh: refreshServerList, onClose: () => setPickerOpen(false),
    isCurrent: () => resolvedPlayerUrlRef.current === resolvedPlayerUrl,
  } : null;
  return { pickNonce, setPickNonce, openWebview, retryPlayback, setSelection, serverPicker,
    arabicPickerOpen: !!serverPicker && pickerOpen, setPickerOpen };
}
