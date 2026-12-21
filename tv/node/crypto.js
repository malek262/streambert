"use strict";
// Synchronous crypto subset backed by the vendored noble/fflate bundle.
// WebCrypto is async, and the ported resolvers hash and decrypt inline.

const { md5, sha1, sha256, cbc, inflateSync, unzlibSync, gunzipSync, unzipSync } =
  require("../vendor/crypto.mjs");
const { Buffer } = require("./buffer.js");

const HASHES = { md5, sha1, sha256, "sha-1": sha1, "sha-256": sha256 };

function toBytes(value, encoding) {
  if (typeof value === "string") return Buffer.from(value, encoding || "utf8");
  if (value instanceof Uint8Array) return value;
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  throw new TypeError("crypto: unsupported input");
}

function createHash(algorithm) {
  const impl = HASHES[String(algorithm).toLowerCase()];
  if (!impl) throw new Error(`crypto.createHash: unsupported algorithm ${algorithm}`);
  const chunks = [];
  return {
    update(data, encoding) {
      chunks.push(toBytes(data, encoding));
      return this;
    },
    digest(encoding) {
      const input = Buffer.concat(chunks);
      const out = impl(input);
      return encoding ? Buffer.from(out).toString(encoding) : Buffer.from(out);
    },
  };
}

function createCipher(algorithm, key, iv, encrypt) {
  const name = String(algorithm).toLowerCase();
  if (!/^aes-(128|192|256)-cbc$/.test(name)) {
    throw new Error(`crypto: unsupported cipher ${algorithm}`);
  }
  const keyBytes = toBytes(key);
  const ivBytes = toBytes(iv);
  const chunks = [];
  let autoPadding = true;
  return {
    setAutoPadding(value) {
      autoPadding = value !== false;
      return this;
    },
    update(data, encoding) {
      // The whole plaintext is processed at final(): the vendored cipher is a
      // one-shot API and the callers concatenate update() + final().
      chunks.push(toBytes(data, encoding));
      return Buffer.alloc(0);
    },
    final() {
      const input = Buffer.concat(chunks);
      const cipher = cbc(keyBytes, ivBytes, { disablePadding: !autoPadding });
      const out = encrypt ? cipher.encrypt(input) : cipher.decrypt(input);
      return Buffer.from(out);
    },
  };
}

const crypto = {
  createHash,
  createCipheriv: (algorithm, key, iv) => createCipher(algorithm, key, iv, true),
  createDecipheriv: (algorithm, key, iv) => createCipher(algorithm, key, iv, false),
  randomBytes(size) {
    const out = new Uint8Array(size);
    globalThis.crypto.getRandomValues(out);
    return Buffer.from(out);
  },
  randomUUID() {
    return globalThis.crypto.randomUUID();
  },
  timingSafeEqual(a, b) {
    const left = toBytes(a);
    const right = toBytes(b);
    if (left.length !== right.length) return false;
    let diff = 0;
    for (let i = 0; i < left.length; i += 1) diff |= left[i] ^ right[i];
    return diff === 0;
  },
  getRandomValues: (array) => globalThis.crypto.getRandomValues(array),
  webcrypto: globalThis.crypto,
  // zlib-compatible helpers so a single import can serve both namespaces.
  inflateRawSync: (data) => Buffer.from(inflateSync(toBytes(data))),
  inflateSync: (data) => Buffer.from(unzlibSync(toBytes(data))),
  gunzipSync: (data) => Buffer.from(gunzipSync(toBytes(data))),
  unzipSync: (data) => unzipSync(toBytes(data)),
};

module.exports = crypto;
module.exports.default = crypto;
