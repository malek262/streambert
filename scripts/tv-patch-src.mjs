// One-off source patch for the Android TV port.
// Every replacement must apply exactly once (or the declared number of times),
// otherwise the script fails instead of leaving a half-patched tree.

import { readFileSync, writeFileSync } from "node:fs";

const root = decodeURIComponent(new URL("..", import.meta.url).pathname);
let failures = 0;

function patch(file, edits) {
  const path = `${root}${file}`;
  let source = readFileSync(path, "utf8");
  for (const [from, to, expected = 1] of edits) {
    const count = source.split(from).length - 1;
    if (count !== expected) {
      console.error(`FAIL ${file}: expected ${expected} match(es), found ${count} for:\n${from.slice(0, 120)}`);
      failures += 1;
      continue;
    }
    source = source.split(from).join(to);
  }
  writeFileSync(path, source);
  console.log(`patched ${file}`);
}

const CAP_IMPORT = 'import { capabilities } from "../platform/capabilities.js";';
const GUEST_IMPORT = 'import PlayerGuest from "../components/PlayerGuest";';

patch("src/pages/MoviePage.jsx", [
  [
    'import DownloadModal from "../components/DownloadModal";',
    `import DownloadModal from "../components/DownloadModal";\n${GUEST_IMPORT}\n${CAP_IMPORT}`,
  ],
  ["<webview", "<PlayerGuest", 1],
  [
    "{!isUnreleased && !restricted && (",
    "{capabilities.downloads && !isUnreleased && !restricted && (",
  ],
  [
    "hidden={sourceNoDownload(playerSource)}",
    "hidden={!capabilities.downloads || sourceNoDownload(playerSource)}",
  ],
  ["{showDownload && (\n        <DownloadModal", "{showDownload && capabilities.downloads && (\n        <DownloadModal"],
]);

patch("src/pages/TVPage.jsx", [
  [
    'import SeasonDownloadModal from "../components/SeasonDownloadModal";',
    `import SeasonDownloadModal from "../components/SeasonDownloadModal";\n${GUEST_IMPORT}\n${CAP_IMPORT}`,
  ],
  ["<webview", "<PlayerGuest", 1],
  [
    "hidden={sourceNoDownload(playerSource)}",
    "hidden={!capabilities.downloads || sourceNoDownload(playerSource)}",
    1,
  ],
  ["{showSeasonDownload && (", "{showSeasonDownload && capabilities.downloads && ("],
  ["{showDownload && (\n        <DownloadModal", "{showDownload && capabilities.downloads && (\n        <DownloadModal"],
  [
    "          onDownload={() => {\n            setDlTarget({",
    "          onDownload={() => {\n            if (!capabilities.downloads) return;\n            setDlTarget({",
  ],
]);

patch("src/components/LiveTvPlayer.jsx", [
  ["<webview", "<PlayerGuest", 1],
  ['import { playerPageOptions } from "../utils/playerPageOptions.mjs";', `import { playerPageOptions } from "../utils/playerPageOptions.mjs";\n${GUEST_IMPORT}`],
]);

patch("src/components/TrailerModal.jsx", [
  ["<webview", "<PlayerGuest", 1],
  ['import { CloseIcon, ExternalLinkIcon } from "./Icons";', `import { CloseIcon, ExternalLinkIcon } from "./Icons";\n${GUEST_IMPORT}`],
]);

patch("src/components/Sidebar.jsx", [
  [
    '      <SideBtn\n        active={railPage === "downloads"}',
    '      {capabilities.downloads && (\n      <SideBtn\n        active={railPage === "downloads"}',
  ],
  [
    '        badge={activeDownloads > 0 ? activeDownloads : null}\n      />',
    '        badge={activeDownloads > 0 ? activeDownloads : null}\n      />\n      )}',
  ],
  ['import { useTranslation } from "react-i18next";', `import { useTranslation } from "react-i18next";\n${CAP_IMPORT}`, 1],
]);

patch("src/App.jsx", [
  ['import { logger } from "./utils/logger";', `import { logger } from "./utils/logger";\nimport { capabilities } from "./platform/capabilities.js";`],
  ['{page === "downloads" && (', '{page === "downloads" && capabilities.downloads && ('],
  [
    "    window.electron.getDownloads().then(async (list) => {",
    "    if (!capabilities.downloads) return;\n    window.electron.getDownloads().then(async (list) => {",
  ],
  [
    "    const handler = window.electron.onDownloadProgress((update) => {",
    "    if (!capabilities.downloads) return undefined;\n    const handler = window.electron.onDownloadProgress((update) => {",
  ],
]);

// Settings: the nav entry and the section body disappear on TV, and Discord is
// not available either.
{
  const file = "src/pages/SettingsPage.jsx";
  const path = `${root}${file}`;
  let source = readFileSync(path, "utf8");
  if (!source.includes("const SECTION_NAV = [")) {
    console.error(`FAIL ${file}: SECTION_NAV not found`);
    failures += 1;
  } else {
    source = source.replace("const SECTION_NAV = [", "const SECTION_NAV_ALL = [");
    const start = source.indexOf("const SECTION_NAV_ALL = [");
    const end = source.indexOf("\n];", start);
    if (end < 0) {
      console.error(`FAIL ${file}: SECTION_NAV end not found`);
      failures += 1;
    } else {
      const insert =
        '\nconst SECTION_NAV = SECTION_NAV_ALL.filter(\n  (section) => capabilities.downloads || (section.id !== "downloads" && section.id !== "discordRpc"),\n);\n';
      source = `${source.slice(0, end + 3)}${insert}${source.slice(end + 3)}`;
    }
  }
  const anchor = '<div ref={secDownloads} style={{ scrollMarginTop: 80 }}>';
  if (!source.includes(anchor)) {
    console.error(`FAIL ${file}: downloads section body not found`);
    failures += 1;
  } else {
    source = source.replace(
      anchor,
      '<div ref={secDownloads} data-tv-hide={capabilities.downloads ? undefined : "true"} style={{ scrollMarginTop: 80 }}>',
    );
  }
  const importAnchor = 'import { useTranslation } from "react-i18next";';
  if (!source.includes(importAnchor)) {
    console.error(`FAIL ${file}: import anchor not found`);
    failures += 1;
  } else {
    source = source.replace(importAnchor, `${importAnchor}\n${CAP_IMPORT}`);
  }
  writeFileSync(path, source);
  console.log(`patched ${file}`);
}

if (failures > 0) {
  console.error(`${failures} patch(es) failed`);
  process.exit(1);
}
console.log("all patches applied");
