"use strict";
// os subset. Paths point at the virtual filesystem; there is no real home.

const os = {
  EOL: "\n",
  tmpdir: () => "/tmp",
  homedir: () => "/home/user",
  hostname: () => "android-tv",
  platform: () => "android",
  type: () => "Linux",
  release: () => "0.0.0",
  arch: () => "arm64",
  cpus: () => [{ model: "android", speed: 0 }],
  totalmem: () => 0,
  freemem: () => 0,
  uptime: () => 0,
  userInfo: () => ({ username: "user", homedir: "/home/user", shell: null }),
  networkInterfaces: () => ({}),
};

module.exports = os;
module.exports.default = os;
