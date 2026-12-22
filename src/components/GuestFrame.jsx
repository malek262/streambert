// Android TV guest: a cross-origin iframe with the <webview> API the pages use.
//
// Desktop loads providers in an Electron <webview>; on TV the same provider
// page is framed inside the shell WebView and driven through the injected
// guest agent (see src/platform/tv/guest.js). The imperative surface mirrors
// <webview> so the pages keep their ref-based code.

import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import * as guest from "../platform/tv/guest.js";

const GuestFrame = forwardRef(function GuestFrame(
  {
    src,
    sandbox,
    style,
    className,
    allowFullScreen = true,
    // Electron-only attributes; accepted so the pages' JSX stays unchanged.
    partition: _partition,
    allowpopups: _allowpopups,
    useragent: _useragent,
    ...rest
  },
  ref,
) {
  const frameRef = useRef(null);
  const sessionRef = useRef(null);
  const urlRef = useRef(src || "about:blank");
  const appliedRef = useRef(null);

  useEffect(() => {
    const session = guest.registerGuest(frameRef.current);
    sessionRef.current = session;
    session.url = src || "about:blank";
    return () => {
      guest.unregisterGuest(session.id);
      sessionRef.current = null;
    };
    // The session belongs to the element, not to the url.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (appliedRef.current === src) return;
    appliedRef.current = src;
    urlRef.current = src || "about:blank";
    if (frameRef.current) frameRef.current.src = urlRef.current;
  }, [src]);

  useImperativeHandle(
    ref,
    () => ({
      getWebContentsId: () => sessionRef.current?.id ?? null,
      getURL: () => urlRef.current,
      loadURL: (url) => {
        urlRef.current = url;
        if (frameRef.current) frameRef.current.src = url;
        return Promise.resolve();
      },
      executeJavaScript: (code) => guest.executeInGuest(sessionRef.current?.id, code),
      addEventListener: (type, fn) => {
        const id = sessionRef.current?.id;
        if (id == null) return;
        guest.addGuestListener(id, type, fn);
      },
      removeEventListener: (type, fn) => {
        const id = sessionRef.current?.id;
        if (id == null) return;
        guest.removeGuestListener(id, type, fn);
      },
      get src() {
        return urlRef.current;
      },
      set src(value) {
        urlRef.current = value;
        if (frameRef.current) frameRef.current.src = value;
      },
    }),
    [],
  );

  return (
    <iframe
      ref={frameRef}
      title="streambert-guest"
      data-tv-guest="1"
      tabIndex={0}
      className={className}
      style={style}
      // Electron's <webview sandbox> is the OS-level process sandbox, not the
      // iframe restriction, so the desktop guest could open windows and show
      // dialogs. Providers check for exactly that and refuse a sandboxed
      // frame, so the attribute is not applied here. The host keeps the same
      // protections it had: navigation away from the packaged origin is
      // refused, popups are dropped, and no bridge is exposed to the guest.
      // eslint-disable-next-line no-unused-vars
      data-sandbox={sandbox ? "ignored" : undefined}
      allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
      allowFullScreen={allowFullScreen}
      {...rest}
    />
  );
});

export default GuestFrame;
