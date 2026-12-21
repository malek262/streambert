"use strict";
// Buffer subset used by the ported main-process modules.
// Node methods covered: from, alloc, concat, isBuffer, byteLength, toString,
// subarray, readUInt16/32 BE/LE, write, equals, indexOf, length.

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8");

function normalizeEncoding(encoding) {
  const value = String(encoding || "utf8").toLowerCase();
  if (value === "utf-8") return "utf8";
  if (value === "ucs2" || value === "ucs-2" || value === "utf16le") return "utf16le";
  if (value === "binary" || value === "ascii") return "latin1";
  return value;
}

function bytesFromString(value, encoding) {
  const enc = normalizeEncoding(encoding);
  if (enc === "base64" || enc === "base64url") {
    const normalized = String(value).replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
    return out;
  }
  if (enc === "hex") {
    const clean = String(value).replace(/[^0-9a-fA-F]/g, "");
    const out = new Uint8Array(Math.floor(clean.length / 2));
    for (let i = 0; i < out.length; i += 1) {
      out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
  }
  if (enc === "latin1") {
    const out = new Uint8Array(String(value).length);
    for (let i = 0; i < out.length; i += 1) out[i] = String(value).charCodeAt(i) & 0xff;
    return out;
  }
  if (enc === "utf16le") {
    const out = new Uint8Array(String(value).length * 2);
    for (let i = 0; i < String(value).length; i += 1) {
      const code = String(value).charCodeAt(i);
      out[i * 2] = code & 0xff;
      out[i * 2 + 1] = (code >> 8) & 0xff;
    }
    return out;
  }
  return textEncoder.encode(String(value));
}

function stringFromBytes(bytes, encoding) {
  const enc = normalizeEncoding(encoding);
  if (enc === "base64") {
    let binary = "";
    for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
  }
  if (enc === "base64url") {
    return stringFromBytes(bytes, "base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  if (enc === "hex") {
    let out = "";
    for (let i = 0; i < bytes.length; i += 1) out += bytes[i].toString(16).padStart(2, "0");
    return out;
  }
  if (enc === "latin1") {
    let out = "";
    for (let i = 0; i < bytes.length; i += 1) out += String.fromCharCode(bytes[i]);
    return out;
  }
  if (enc === "utf16le") {
    let out = "";
    for (let i = 0; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode(bytes[i] | (bytes[i + 1] << 8));
    }
    return out;
  }
  return textDecoder.decode(bytes);
}

class Buffer extends Uint8Array {
  static from(value, encodingOrOffset, length) {
    if (typeof value === "string") {
      const bytes = bytesFromString(value, encodingOrOffset);
      const out = new Buffer(bytes.length);
      out.set(bytes);
      return out;
    }
    if (value instanceof ArrayBuffer) {
      return new Buffer(value, encodingOrOffset || 0, length === undefined ? value.byteLength - (encodingOrOffset || 0) : length);
    }
    if (ArrayBuffer.isView(value)) {
      const out = new Buffer(value.byteLength);
      out.set(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
      return out;
    }
    if (Array.isArray(value)) {
      const out = new Buffer(value.length);
      for (let i = 0; i < value.length; i += 1) out[i] = Number(value[i]) & 0xff;
      return out;
    }
    throw new TypeError("Buffer.from: unsupported value");
  }

  static alloc(size, fill = 0) {
    const out = new Buffer(size);
    if (fill) out.fill(typeof fill === "number" ? fill : bytesFromString(fill, "utf8")[0] || 0);
    return out;
  }

  static allocUnsafe(size) {
    return new Buffer(size);
  }

  static concat(list, totalLength) {
    const items = Array.isArray(list) ? list : [];
    let total = 0;
    for (const item of items) total += item ? item.length : 0;
    const size = totalLength === undefined ? total : totalLength;
    const out = new Buffer(size);
    let offset = 0;
    for (const item of items) {
      if (!item) continue;
      const chunk = item instanceof Uint8Array ? item : Buffer.from(item);
      const copy = Math.min(chunk.length, size - offset);
      if (copy <= 0) break;
      out.set(chunk.subarray(0, copy), offset);
      offset += copy;
    }
    return out;
  }

  static isBuffer(value) {
    return value instanceof Buffer;
  }

  static byteLength(value, encoding) {
    if (typeof value === "string") return bytesFromString(value, encoding).length;
    if (ArrayBuffer.isView(value)) return value.byteLength;
    if (value instanceof ArrayBuffer) return value.byteLength;
    return 0;
  }

  toString(encoding, start = 0, end = this.length) {
    const from = Math.max(0, start);
    const to = Math.min(this.length, end);
    return stringFromBytes(this.subarray(from, to), encoding);
  }

  subarray(start = 0, end = this.length) {
    const from = start < 0 ? Math.max(0, this.length + start) : start;
    const to = end < 0 ? Math.max(0, this.length + end) : Math.min(this.length, end);
    const view = new Buffer(this.buffer, this.byteOffset + from, Math.max(0, to - from));
    return view;
  }

  slice(start, end) {
    return Buffer.from(this.subarray(start, end));
  }

  write(value, offset = 0, length, encoding = "utf8") {
    const bytes = bytesFromString(value, encoding);
    const max = length === undefined ? this.length - offset : Math.min(length, this.length - offset);
    const count = Math.min(bytes.length, Math.max(0, max));
    this.set(bytes.subarray(0, count), offset);
    return count;
  }

  readUInt8(offset = 0) {
    return this[offset];
  }

  readUInt16BE(offset = 0) {
    return (this[offset] << 8) | this[offset + 1];
  }

  readUInt16LE(offset = 0) {
    return this[offset] | (this[offset + 1] << 8);
  }

  readUInt32BE(offset = 0) {
    return ((this[offset] << 24) | (this[offset + 1] << 16) | (this[offset + 2] << 8) | this[offset + 3]) >>> 0;
  }

  readUInt32LE(offset = 0) {
    return (this[offset] | (this[offset + 1] << 8) | (this[offset + 2] << 16) | (this[offset + 3] << 24)) >>> 0;
  }

  equals(other) {
    if (!other || other.length !== this.length) return false;
    for (let i = 0; i < this.length; i += 1) if (this[i] !== other[i]) return false;
    return true;
  }

  indexOf(value, byteOffset = 0) {
    const needle = typeof value === "string" ? bytesFromString(value, "utf8") : value;
    if (!needle || needle.length === 0) return -1;
    for (let i = byteOffset; i + needle.length <= this.length; i += 1) {
      let match = true;
      for (let j = 0; j < needle.length; j += 1) {
        if (this[i + j] !== needle[j]) {
          match = false;
          break;
        }
      }
      if (match) return i;
    }
    return -1;
  }
}

module.exports = { Buffer };
module.exports.default = Buffer;

// The desktop modules use the node global, not require("buffer"). Installing
// it here means every shim that pulls this file in also fixes the modules.
if (typeof globalThis.Buffer === "undefined") {
  globalThis.Buffer = Buffer;
}
