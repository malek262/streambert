// The player guest, one component for both hosts.
//
// Desktop loads providers in an Electron <webview>; Android TV frames them in
// the shell WebView and drives them through the injected guest agent. The
// pages keep their ref-based code because both branches expose the same
// imperative surface (getURL, getWebContentsId, executeJavaScript, loadURL,
// addEventListener for the load and console events).

import { forwardRef } from "react";
import { isTv } from "../platform/capabilities.js";
import GuestFrame from "./GuestFrame.jsx";

const PlayerGuest = forwardRef(function PlayerGuest(props, ref) {
  if (isTv) return <GuestFrame ref={ref} {...props} />;
  const {
    src,
    style,
    className,
    sandbox,
    partition,
    allowpopups,
    allowfullscreen,
    useragent,
    ...rest
  } = props;
  return (
    <webview
      ref={ref}
      src={src}
      style={style}
      className={className}
      sandbox={sandbox}
      partition={partition}
      allowpopups={allowpopups}
      allowfullscreen={allowfullscreen}
      useragent={useragent}
      {...rest}
    />
  );
});

export default PlayerGuest;
