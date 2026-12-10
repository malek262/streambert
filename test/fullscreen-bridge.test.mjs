import assert from "node:assert/strict";
import test from "node:test";
import {
  BRIDGE_JS,
  SIGNAL_PREFIX,
  applyToAllFrames,
  attach,
} from "../src/ipc/fullscreenBridge.js";

// The bridge is injected into provider pages, so it is exercised here against a
// minimal stand-in for a browser frame: the point is the contract (a request is
// reported, the page's own fullscreen state stays coherent, the native API is
// never called), not the DOM.
function makeFrame() {
  const events = [];
  const logs = [];
  let nativeEnter = 0;
  let nativeExit = 0;

  function FakeElement() {}
  FakeElement.prototype.requestFullscreen = function () {
    nativeEnter += 1;
    return Promise.reject(new Error("native fullscreen must not be used"));
  };
  FakeElement.prototype.webkitRequestFullscreen = function () {
    nativeEnter += 1;
    return Promise.reject(new Error("native fullscreen must not be used"));
  };

  function FakeDocument() {}
  FakeDocument.prototype.exitFullscreen = function () {
    nativeExit += 1;
    return Promise.resolve();
  };
  FakeDocument.prototype.webkitExitFullscreen = function () {
    nativeExit += 1;
    return Promise.resolve();
  };

  const document = new FakeDocument();
  document.dispatchEvent = (event) => {
    events.push(event.type);
    return true;
  };

  const window = {
    console: {
      log: (message) => logs.push(message),
      info: (message) => logs.push(message),
      warn: (message) => logs.push(message),
      error: (message) => logs.push(message),
    },
  };

  const run = new Function(
    "window",
    "document",
    "Element",
    "Document",
    "Event",
    BRIDGE_JS,
  );
  const inject = () => run(window, document, FakeElement, FakeDocument, Event);

  return {
    window,
    document,
    events,
    logs,
    inject,
    element: () => new FakeElement(),
    nativeCalls: () => ({ enter: nativeEnter, exit: nativeExit }),
  };
}

test("a fullscreen request is reported and the native API is never called", async () => {
  const frame = makeFrame();
  frame.inject();

  const element = frame.element();
  await element.requestFullscreen();

  assert.deepEqual(frame.logs, [`${SIGNAL_PREFIX}enter`]);
  assert.equal(frame.document.fullscreenElement, element);
  assert.equal(frame.document.webkitFullscreenElement, element);
  assert.ok(frame.events.includes("fullscreenchange"));
  assert.deepEqual(frame.nativeCalls(), { enter: 0, exit: 0 });
});

test("leaving fullscreen is reported and clears the page's state", async () => {
  const frame = makeFrame();
  frame.inject();

  await frame.element().requestFullscreen();
  await frame.document.exitFullscreen();

  assert.deepEqual(frame.logs, [`${SIGNAL_PREFIX}enter`, `${SIGNAL_PREFIX}exit`]);
  assert.equal(frame.document.fullscreenElement, null);
  assert.deepEqual(frame.nativeCalls(), { enter: 0, exit: 0 });
});

test("repeated requests and exits are not reported twice", async () => {
  const frame = makeFrame();
  frame.inject();

  await frame.element().requestFullscreen();
  await frame.element().requestFullscreen();
  await frame.document.exitFullscreen();
  await frame.document.exitFullscreen();

  assert.deepEqual(frame.logs, [`${SIGNAL_PREFIX}enter`, `${SIGNAL_PREFIX}exit`]);
});

test("the host can tell the frame that fullscreen changed", () => {
  const frame = makeFrame();
  frame.inject();
  const state = frame.window.__streambertFullscreen;

  state.sync(true);
  assert.equal(state.active, true);
  assert.ok(frame.events.includes("fullscreenchange"));

  const before = frame.events.length;
  state.sync(true); // no change, no event
  assert.equal(frame.events.length, before);

  state.sync(false);
  assert.equal(state.active, false);
  assert.equal(frame.document.fullscreenElement, null);
});

test("the bridge installs once per frame", async () => {
  const frame = makeFrame();
  frame.inject();
  const first = frame.element().requestFullscreen;
  frame.inject();
  assert.equal(frame.element().requestFullscreen, first);
  await frame.element().requestFullscreen();
  assert.deepEqual(frame.logs, [`${SIGNAL_PREFIX}enter`]);
});

test("a frame without the vendor methods is left alone", () => {
  const frame = makeFrame();
  delete frame.window.console.log;
  frame.inject();
  // No console.log: the request still flips the local state and must not throw.
  const element = frame.element();
  element.requestFullscreen();
  assert.equal(frame.document.fullscreenElement, element);
});

// ── Wiring ───────────────────────────────────────────────────────────────────

function makeWebContents(frames = []) {
  const handlers = new Map();
  return {
    frames,
    handlers,
    isDestroyed: () => false,
    mainFrame: { framesInSubtree: frames },
    on(event, handler) {
      handlers.set(event, handler);
      return this;
    },
    emit(event, ...args) {
      const handler = handlers.get(event);
      if (handler) handler(...args);
    },
  };
}

test("the script is applied to every frame, skipping dead ones", () => {
  const executed = [];
  const frames = [
    { executeJavaScript: (code) => (executed.push("a"), Promise.resolve()) },
    {
      isDestroyed: () => true,
      executeJavaScript: () => (executed.push("dead"), Promise.resolve()),
    },
    { detached: true, executeJavaScript: () => (executed.push("detached"), Promise.resolve()) },
    { executeJavaScript: (code) => (executed.push("b"), Promise.resolve()) },
  ];
  const wc = makeWebContents(frames);
  applyToAllFrames(wc);
  assert.deepEqual(executed, ["a", "b"]);
});

test("console messages from the guest are turned into requests", () => {
  const requests = [];
  const wc = makeWebContents();
  attach(wc, (want) => requests.push(want));

  const onConsole = wc.handlers.get("console-message");
  assert.equal(typeof onConsole, "function");

  // Current Electron shape: (event, details)
  onConsole({}, { message: `${SIGNAL_PREFIX}enter` });
  onConsole({}, { message: `${SIGNAL_PREFIX}exit` });
  // Deprecated shape: (event, level, message, line, sourceId)
  onConsole({}, 0, `${SIGNAL_PREFIX}enter`);
  // Anything else is ignored
  onConsole({}, { message: "some provider log" });
  onConsole({}, 0, "");
  onConsole({}, null);

  assert.deepEqual(requests, [true, false, true]);
});

test("attach registers the frame hooks", () => {
  const wc = makeWebContents();
  attach(wc, () => {});
  for (const event of [
    "dom-ready",
    "did-frame-navigate",
    "did-navigate-in-page",
    "did-frame-finish-load",
    "console-message",
  ]) {
    assert.equal(typeof wc.handlers.get(event), "function", event);
  }
});
