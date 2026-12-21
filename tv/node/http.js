"use strict";
const { createLib } = require("./http-core.js");
module.exports = createLib("http:", { followRedirects: false });
module.exports.default = module.exports;
