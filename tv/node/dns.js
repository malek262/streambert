"use strict";
// DNS lookups are answered by the native resolver (InetAddress), which keeps
// the SSRF guards in the ported modules working against real addresses.

const { callNative } = require("../../src/platform/tv/bridge.js");

async function lookup(hostname, options) {
  const all = !!(options && (options.all || options === true));
  const result = await callNative("dns.lookup", { hostname: String(hostname), all }, { timeoutMs: 15000 });
  const addresses = Array.isArray(result?.addresses) ? result.addresses : [];
  if (all) return addresses;
  const first = addresses[0];
  if (!first) {
    const error = new Error(`ENOTFOUND ${hostname}`);
    error.code = "ENOTFOUND";
    throw error;
  }
  return { address: first.address, family: first.family };
}

const dns = {
  promises: { lookup },
  lookup(hostname, options, callback) {
    if (typeof options === "function") {
      callback = options;
      options = {};
    }
    lookup(hostname, options).then(
      (value) => callback?.(null, value?.address ?? value, value?.family),
      (error) => callback?.(error),
    );
  },
};

module.exports = dns;
module.exports.default = dns;
