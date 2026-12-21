"use strict";
// POSIX path subset. The virtual filesystem is flat and POSIX-only, so the
// Windows branch of node's path module is not needed.

function normalizeParts(parts, allowAboveRoot) {
  const out = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (out.length > 0 && out[out.length - 1] !== "..") out.pop();
      else if (allowAboveRoot) out.push("..");
      continue;
    }
    out.push(part);
  }
  return out;
}

function resolve(...segments) {
  let resolved = "";
  let absolute = false;
  for (let i = segments.length - 1; i >= 0 && !absolute; i -= 1) {
    const segment = String(segments[i] ?? "");
    if (!segment) continue;
    resolved = `${segment}/${resolved}`;
    absolute = segment.charAt(0) === "/";
  }
  const parts = normalizeParts(resolved.split("/"), !absolute);
  const path = parts.join("/");
  return absolute ? `/${path}` : path || ".";
}

function join(...segments) {
  const joined = segments.filter((segment) => segment !== undefined && segment !== null && segment !== "").join("/");
  if (!joined) return ".";
  const absolute = joined.charAt(0) === "/";
  const parts = normalizeParts(joined.split("/"), false);
  const path = parts.join("/");
  return absolute ? `/${path}` : path || ".";
}

function dirname(value) {
  const path = String(value ?? "");
  const index = path.lastIndexOf("/");
  if (index < 0) return ".";
  if (index === 0) return "/";
  return path.slice(0, index);
}

function basename(value, ext) {
  const path = String(value ?? "");
  const base = path.slice(path.lastIndexOf("/") + 1);
  if (ext && base.endsWith(ext) && base !== ext) return base.slice(0, -ext.length);
  return base;
}

function extname(value) {
  const base = basename(value);
  const index = base.lastIndexOf(".");
  if (index <= 0) return "";
  return base.slice(index);
}

function isAbsolute(value) {
  return String(value ?? "").charAt(0) === "/";
}

function normalize(value) {
  const path = String(value ?? "");
  const absolute = isAbsolute(path);
  const parts = normalizeParts(path.split("/"), false);
  const out = parts.join("/");
  if (!out) return absolute ? "/" : ".";
  return absolute ? `/${out}` : out;
}

const path = {
  sep: "/",
  delimiter: ":",
  join,
  resolve,
  dirname,
  basename,
  extname,
  isAbsolute,
  normalize,
  relative(from, to) {
    const a = resolve(from).split("/").filter(Boolean);
    const b = resolve(to).split("/").filter(Boolean);
    let i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i += 1;
    return [...a.slice(i).map(() => ".."), ...b.slice(i)].join("/") || ".";
  },
  parse(value) {
    const dir = dirname(value);
    const base = basename(value);
    const ext = extname(value);
    return { root: isAbsolute(value) ? "/" : "", dir, base, ext, name: ext ? base.slice(0, -ext.length) : base };
  },
  format(parsed) {
    const dir = parsed.dir || parsed.root || "";
    const base = `${parsed.name || ""}${parsed.ext || ""}` || parsed.base || "";
    return dir ? `${dir}/${base}` : base;
  },
  posix: null,
};

path.posix = path;

module.exports = path;
module.exports.default = path;
