"use strict";
// zlib subset backed by the vendored fflate build (synchronous, as node).

const { inflateSync, unzlibSync, gunzipSync, unzipSync } = require("../vendor/crypto.mjs");
const { Buffer } = require("./buffer.js");

const toBytes = (value) => (typeof value === "string" ? Buffer.from(value, "base64") : Buffer.from(value));

const zlib = {
  inflateRawSync: (data) => Buffer.from(inflateSync(toBytes(data))),
  inflateSync: (data) => Buffer.from(unzlibSync(toBytes(data))),
  unzipSync: (data) => Buffer.from(unzlibSync(toBytes(data))),
  gunzipSync: (data) => Buffer.from(gunzipSync(toBytes(data))),
  unzipArchiveSync: (data) => unzipSync(toBytes(data)),
  constants: { Z_OK: 0, Z_STREAM_END: 1 },
};

module.exports = zlib;
module.exports.default = zlib;
