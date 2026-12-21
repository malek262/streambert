// One-off patch: owner branding, the update source, and the trailer button.
import { readFileSync, writeFileSync } from "node:fs";

const root = decodeURIComponent(new URL("..", import.meta.url).pathname);
let failures = 0;

function patch(file, edits) {
  const path = `${root}${file}`;
  let source = readFileSync(path, "utf8");
  for (const [from, to, expected = 1] of edits) {
    const count = source.split(from).length - 1;
    if (count !== expected) {
      console.error(`FAIL ${file}: expected ${expected}, found ${count} for:\n${from.slice(0, 100)}`);
      failures += 1;
      continue;
    }
    source = source.split(from).join(to);
  }
  writeFileSync(path, source);
  console.log(`patched ${file}`);
}

const REPO = "malek262/streambert-android";
const OWNER_URL = "https://github.com/malek262";

// ── Updates: the repo is the owner's, and Codeberg is gone ──────────────────
patch("src/utils/updates.js", [
  ['export const GITHUB_REPO = "truelockmc/streambert";', `export const GITHUB_REPO = "${REPO}";`],
  [
    `  codeberg: {
    id: "codeberg",
    label: "Codeberg",
    apiUrl: \`https://codeberg.org/api/v1/repos/\${CODEBERG_REPO}/releases?limit=10\`,
    headers: { Accept: "application/json" },
    fallbackUrl: \`https://codeberg.org/\${CODEBERG_REPO}/releases\`,
  },
`,
    "",
  ],
  ['export const CODEBERG_REPO = "truelockmc/streambert";\n', ""],
  ["// Supports multiple release sources (GitHub + Codeberg).", "// Releases are published on the owner's GitHub repository."],
]);

// ── Settings: no source toggle, and a developer card ────────────────────────
{
  const file = "src/pages/SettingsPage.jsx";
  const path = `${root}${file}`;
  let source = readFileSync(path, "utf8");

  const start = source.indexOf("        {/* Update source toggle */}");
  const end = source.indexOf("        {result && !result.error && result.hasUpdate && (");
  if (start < 0 || end < 0 || end < start) {
    console.error("FAIL SettingsPage: update source toggle not found");
    failures += 1;
  } else {
    source = `${source.slice(0, start)}${source.slice(end)}`;
  }

  const card = `      {/* Developer */}
      <div
        style={{
          marginTop: 28,
          padding: "18px 20px",
          borderRadius: 12,
          border: "1px solid var(--border)",
          background:
            "linear-gradient(135deg, color-mix(in srgb, var(--red) 12%, transparent), transparent 62%)",
          display: "flex",
          alignItems: "center",
          gap: 16,
          flexWrap: "wrap",
        }}
      >
        <div
          style={{
            width: 48,
            height: 48,
            borderRadius: "50%",
            background: "var(--red)",
            color: "#fff",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontFamily: "var(--font-display)",
            fontSize: 24,
            letterSpacing: 1,
            flexShrink: 0,
          }}
        >
          M
        </div>
        <div style={{ minWidth: 0 }}>
          <div
            style={{
              fontSize: 12,
              letterSpacing: 1.5,
              textTransform: "uppercase",
              color: "var(--text3)",
            }}
          >
            The Developer
          </div>
          <div
            style={{
              fontFamily: "var(--font-display)",
              fontSize: 26,
              letterSpacing: 1,
              color: "var(--text)",
              marginTop: 2,
            }}
          >
            Malek-<span style={{ color: "var(--red)" }}>Rsh</span>
          </div>
          <button
            className="btn btn-ghost"
            style={{ marginTop: 10 }}
            onClick={() => window.electron?.openExternal?.("${OWNER_URL}")}
          >
            github.com/malek262 ↗
          </button>
        </div>
      </div>

`;
  const anchor = "      {/* Auto-check toggle */}";
  if (source.split(anchor).length - 1 !== 1) {
    console.error("FAIL SettingsPage: auto-check anchor not found");
    failures += 1;
  } else {
    source = source.replace(anchor, `${card}${anchor}`);
  }
  writeFileSync(path, source);
  console.log(`patched ${file}`);
}

// ── Help: the banner and the owner's repo ───────────────────────────────────
patch("src/components/KeyboardShortcutsModal.jsx", [
  [
    "        {/* Shortcut rows */}",
    `        {/* Made by */}
        <div
          style={{
            marginBottom: 20,
            padding: "16px 18px",
            borderRadius: 10,
            border: "1px solid color-mix(in srgb, var(--red) 35%, transparent)",
            background:
              "linear-gradient(135deg, color-mix(in srgb, var(--red) 16%, transparent), transparent 65%)",
            textAlign: "center",
          }}
        >
          <div
            style={{
              fontFamily: "var(--font-display)",
              fontSize: 28,
              letterSpacing: 2,
              color: "var(--text)",
            }}
          >
            Made by <span style={{ color: "var(--red)" }}>Malek-Rsh</span>
          </div>
        </div>

        {/* Shortcut rows */}`,
  ],
  ["https://github.com/truelockmc/streambert", `https://github.com/${REPO}`, 2],
]);

// ── Trailer: the key is fetched on its own, not with the whole details call ──
const earlyFetch = (kind) => `  // The trailer button only exists once the key is known, so the key is
  // fetched on its own instead of waiting for the whole details payload.
  useEffect(() => {
    if (!apiKey || !item?.id) return undefined;
    let mounted = true;
    tmdbFetch(\`/${kind}/\${item.id}/videos\`, apiKey)
      .then((data) => {
        if (!mounted) return;
        const youtube = (data?.results || []).filter(
          (video) => video.site === "YouTube" && video.key,
        );
        const trailer =
          youtube.find((video) => video.type === "Trailer" && video.official) ||
          youtube.find((video) => video.type === "Trailer") ||
          youtube[0];
        if (trailer) setTrailerKey(trailer.key);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [item?.id, apiKey]);

`;

patch("src/pages/TVPage.jsx", [
  [
    "  // Trailer key from the appended videos, preferring an official trailer.",
    `${earlyFetch("tv")}  // Trailer key from the appended videos, preferring an official trailer.`,
  ],
  [
    "    setTrailerKey(trailer ? trailer.key : null);",
    "    // A details payload without a YouTube video must not erase a key that\n    // the dedicated request already found.\n    setTrailerKey((previous) => (trailer ? trailer.key : previous));",
  ],
]);

patch("src/pages/MoviePage.jsx", [
  [
    "  // Trailer key from the appended videos, preferring an official trailer.",
    `${earlyFetch("movie")}  // Trailer key from the appended videos, preferring an official trailer.`,
  ],
  [
    "    setTrailerKey(trailer ? trailer.key : null);",
    "    // A details payload without a YouTube video must not erase a key that\n    // the dedicated request already found.\n    setTrailerKey((previous) => (trailer ? trailer.key : previous));",
  ],
]);

if (failures > 0) {
  console.error(`${failures} patch(es) failed`);
  process.exit(1);
}
console.log("all patches applied");
