"use strict";
const { createLib } = require("./http-core.js");
module.exports = createLib("https:", { followRedirects: false });
module.exports.default = module.exports;
