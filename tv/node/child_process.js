"use strict";
// The Android TV build never spawns a process. Downloads and the desktop
// player launch are out of scope, so these throw instead of pretending.

function unavailable(name) {
  return () => {
    throw new Error(`child_process.${name} is not available on Android TV`);
  };
}

const childProcess = {
  exec: unavailable("exec"),
  execSync: unavailable("execSync"),
  execFile: unavailable("execFile"),
  execFileSync: unavailable("execFileSync"),
  spawn: unavailable("spawn"),
  spawnSync: unavailable("spawnSync"),
  fork: unavailable("fork"),
};

module.exports = childProcess;
module.exports.default = childProcess;
