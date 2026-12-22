"use strict";
// node http/https and electron net over the native HTTP bridge.
//
// The native side performs the request with OkHttp and returns one buffered
// response. Callers get the node shape they expect: a ClientRequest that emits
// "response", and an IncomingMessage that emits "data" / "end" / "close".
// Redirects are NOT followed here, exactly like node's http module; the
// electron `net` variant follows them, exactly like Electron's.

const { EventEmitter } = require("./events.js");
const { Buffer } = require("./buffer.js");
const { callNative } = require("../../src/platform/tv/bridge.js");

const DEFAULT_MAX_BYTES = 32 * 1024 * 1024;

function headersToObject(headers) {
  const out = {};
  if (!headers) return out;
  if (typeof headers.forEach === "function" && !Array.isArray(headers)) {
    headers.forEach((value, key) => {
      out[String(key)] = Array.isArray(value) ? value.join(", ") : value;
    });
    return out;
  }
  for (const [key, value] of Object.entries(headers)) {
    out[key] = Array.isArray(value) ? value.join(", ") : value;
  }
  return out;
}

function buildUrl(defaultProtocol, options) {
  if (typeof options === "string") return options;
  if (options.href) return options.href;
  if (options.url) return options.url;
  const protocol = options.protocol || defaultProtocol;
  const host = options.hostname || options.host || "localhost";
  const port = options.port ? `:${options.port}` : "";
  const path = options.path || "/";
  const auth = options.auth ? `${options.auth}@` : "";
  return `${protocol}//${auth}${host}${port}${path}`;
}

class IncomingMessage extends EventEmitter {
  constructor(statusCode, statusMessage, headers, body) {
    super();
    this.statusCode = statusCode;
    this.statusMessage = statusMessage || "";
    this.headers = headers;
    this.rawHeaders = Object.entries(headers).flatMap(([key, value]) => [key, String(value)]);
    this._body = body;
    this._destroyed = false;
    this.complete = false;
  }

  setEncoding() {
    return this;
  }

  resume() {
    return this;
  }

  destroy() {
    this._destroyed = true;
    return this;
  }

  pipe(destination) {
    if (this._body && this._body.length && typeof destination?.write === "function") {
      destination.write(this._body);
    }
    if (typeof destination?.end === "function") destination.end();
    return destination;
  }

  _deliver() {
    if (this._destroyed) return;
    if (this._body && this._body.length) this.emit("data", this._body);
    this.complete = true;
    this.emit("end");
    this.emit("close");
  }
}

class ClientRequest extends EventEmitter {
  constructor(defaultProtocol, options, callback, { followRedirects = false } = {}) {
    super();
    this._defaultProtocol = defaultProtocol;
    this._options = typeof options === "string" ? { url: options } : { ...options };
    this._headers = headersToObject(this._options.headers);
    this._chunks = [];
    this._ended = false;
    this._destroyed = false;
    this._timeoutMs = Number(this._options.timeout) || 0;
    this._followRedirects = followRedirects;
    this.method = String(this._options.method || "GET").toUpperCase();
    if (typeof callback === "function") this.once("response", callback);
  }

  setHeader(name, value) {
    this._headers[name] = Array.isArray(value) ? value.join(", ") : value;
    return this;
  }

  getHeader(name) {
    return this._headers[name];
  }

  removeHeader(name) {
    delete this._headers[name];
    return this;
  }

  setTimeout(ms, callback) {
    this._timeoutMs = Number(ms) || 0;
    if (typeof callback === "function") this.once("timeout", callback);
    return this;
  }

  write(chunk, encoding, callback) {
    if (typeof encoding === "function") {
      callback = encoding;
      encoding = undefined;
    }
    if (chunk) this._chunks.push(typeof chunk === "string" ? Buffer.from(chunk, encoding || "utf8") : Buffer.from(chunk));
    if (typeof callback === "function") callback();
    return true;
  }

  end(chunk, encoding, callback) {
    if (typeof chunk === "function") {
      callback = chunk;
      chunk = undefined;
    } else if (typeof encoding === "function") {
      callback = encoding;
      encoding = undefined;
    }
    if (chunk) this.write(chunk, encoding);
    if (this._ended) return this;
    this._ended = true;
    this._send();
    if (typeof callback === "function") callback();
    return this;
  }

  destroy(error) {
    this._destroyed = true;
    if (error) this.emit("error", error);
    return this;
  }

  abort() {
    return this.destroy();
  }

  async _send() {
    const url = buildUrl(this._defaultProtocol, this._options);
    const body = this._chunks.length ? Buffer.concat(this._chunks) : null;
    try {
      const result = await callNative(
        "http.request",
        {
          url,
          method: this.method,
          headers: this._headers,
          bodyBase64: body ? body.toString("base64") : null,
          timeoutMs: this._timeoutMs || 30000,
          followRedirects: this._followRedirects,
          maxBytes: DEFAULT_MAX_BYTES,
        },
        { timeoutMs: (this._timeoutMs || 30000) + 5000 },
      );
      if (this._destroyed) return;
      const headers = {};
      for (const [key, value] of Object.entries(result?.headers || {})) {
        const name = String(key).toLowerCase();
        if (name === "set-cookie") {
          // node gives the cookie jar an array here.
          headers[name] = Array.isArray(value) ? value : [value];
        } else {
          headers[name] = Array.isArray(value) ? value.join(", ") : value;
        }
      }
      const payload = result?.bodyBase64 ? Buffer.from(result.bodyBase64, "base64") : Buffer.alloc(0);
      const response = new IncomingMessage(result?.status || 0, result?.statusText || "", headers, payload);
      this.emit("response", response);
      response._deliver();
    } catch (error) {
      if (this._destroyed) return;
      this.emit("error", error);
    }
  }
}

function createLib(defaultProtocol, { followRedirects = false } = {}) {
  const lib = {
    request(options, callback) {
      return new ClientRequest(defaultProtocol, options, callback, { followRedirects });
    },
    get(options, callback) {
      const request = lib.request(options, callback);
      request.end();
      return request;
    },
    Agent: class Agent {
      constructor(options) {
        this.options = options || {};
      }
    },
    globalAgent: null,
    createServer() {
      throw new Error("http.createServer is not available on Android TV");
    },
  };
  lib.globalAgent = new lib.Agent({ keepAlive: true });
  return lib;
}

module.exports = { createLib, ClientRequest, IncomingMessage };
