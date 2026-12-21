"use strict";
// node `net` subset: only the address helpers the SSRF guards use.

function isIPv4(value) {
  const parts = String(value).split(".");
  if (parts.length !== 4) return false;
  return parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}

function isIPv6(value) {
  const text = String(value);
  if (!text.includes(":")) return false;
  if (/^::ffff:\d+\.\d+\.\d+\.\d+$/i.test(text)) return isIPv4(text.split(":").pop());
  return /^[0-9a-f:]+$/i.test(text) && text.split("::").length <= 2;
}

const net = {
  isIPv4,
  isIPv6,
  isIP: (value) => (isIPv4(value) ? 4 : isIPv6(value) ? 6 : 0),
  connect() {
    throw new Error("net.connect is not available on Android TV");
  },
  Socket: class Socket {},
};

module.exports = net;
module.exports.default = net;
