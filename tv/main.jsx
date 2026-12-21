// Android TV entry.
//
// The boot order is a correctness requirement: src/utils/storage.js decides
// whether Electron exists while it is being imported, and App.jsx reads saved
// items, watch events and progress inside state initialisers. So the bridge is
// installed and the main-process bundle is loaded before any app module is
// evaluated - the app itself is imported dynamically, after that.

import React from "react";
import ReactDOM from "react-dom/client";

import "../src/styles/global.css";
import "../src/styles/cards.css";
import "../src/styles/detail.css";
import "../src/styles/discover.css";
import "../src/styles/sidebar.css";
import "../src/styles/iptv.css";
import "../src/styles/tv.css";

import { callNative, callNativeSafe, installBridge } from "../src/platform/tv/bridge.js";
import { installElectronBridge, setMainProcess } from "../src/platform/tv/electron-shim.js";

const PROTOCOL = 1;

function showFailure(reason) {
  const root = document.getElementById("root");
  if (root) {
    root.innerHTML = "";
    const box = document.createElement("div");
    box.className = "tv-boot-error";
    box.textContent = `Streambert could not start: ${reason}`;
    root.appendChild(box);
  }
  callNativeSafe("app.bootFailed", { reason: String(reason).slice(0, 200) });
}

async function boot() {
  installBridge();

  const info = await callNative("app.info", {}, { timeoutMs: 10000 });
  if (!info || info.protocol !== PROTOCOL) {
    throw new Error(`unsupported host protocol ${info?.protocol ?? "none"}`);
  }

  const mainUrl = new URL("./main-process.bundle.js", document.baseURI).href;
  const main = await import(/* @vite-ignore */ mainUrl);
  // esbuild wraps a CommonJS entry in a default export.
  setMainProcess(main.default ?? main);
  installElectronBridge();

  const { installRemoteInput } = await import("../src/platform/tv/remote.js");
  await import("../src/i18n");
  const { default: App } = await import("../src/App");

  installRemoteInput({
    // No handler means the app has nothing to go back to: let the host leave.
    onBack: () => {
      const handler = window.__STREAMBERT_TV__?.backHandler;
      if (typeof handler !== "function") return false;
      return handler() !== false;
    },
    onSearch: () => window.__STREAMBERT_TV__?.searchHandler?.(),
  });

  document.documentElement.classList.add("tv");
  ReactDOM.createRoot(document.getElementById("root")).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
  callNativeSafe("app.ready", {});
}

boot().catch((error) => {
  showFailure(error?.message || error);
});
