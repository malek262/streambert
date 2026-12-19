// End-to-end check of the built-in download path: renderer → IPC → engine →
// file, including the subtitle that must land next to the video.
const { app, BrowserWindow } = require("electron");
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "streambert-dl-smoke-"));
app.setPath("userData", path.join(workDir, "userData"));

const segment = (seed) => {
  const buffer = Buffer.alloc(376);
  buffer[0] = 0x47;
  buffer.fill(seed, 1);
  return buffer;
};

function startServer() {
  const parts = [segment(1), segment(2), segment(3)];
  const playlist = [
    "#EXTM3U",
    "#EXT-X-TARGETDURATION:10",
    ...parts.flatMap((_, index) => ["#EXTINF:9.9,", `s${index}.ts`]),
    "#EXT-X-ENDLIST",
  ].join("\n");
  const routes = {
    "/playlist.m3u8": () => [playlist, "application/vnd.apple.mpegurl"],
    "/s0.ts": () => [parts[0], "video/mp2t"],
    "/s1.ts": () => [parts[1], "video/mp2t"],
    "/s2.ts": () => [parts[2], "video/mp2t"],
    "/arabic.srt": () => ["1\n00:00:01,000 --> 00:00:02,000\nhello\n", "text/plain"],
  };
  const server = http.createServer((req, res) => {
    const route = routes[req.url.split("?")[0]];
    if (!route) {
      res.writeHead(404);
      res.end();
      return;
    }
    const [body, type] = route();
    res.writeHead(200, { "content-type": type, "content-length": Buffer.byteLength(body) });
    res.end(body);
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () =>
      resolve({ url: `http://127.0.0.1:${server.address().port}`, bytes: parts.length * 376 }),
    );
  });
}

async function main() {
  const server = await startServer();
  const downloadsIpc = require("../src/ipc/downloads");
  const win = new BrowserWindow({
    show: false,
    webPreferences: { preload: path.resolve("preload.js"), contextIsolation: true },
  });
  downloadsIpc.register(() => win);

  const page = path.join(workDir, "page.html");
  fs.writeFileSync(page, "<!doctype html><html><body>smoke</body></html>");
  await win.loadFile(page);

  const dir = path.join(workDir, "downloads");
  fs.mkdirSync(dir, { recursive: true });

  // A refusal must come back as { ok: false, error }: a rejected invoke would
  // leave the modal without a word to show.
  const refusals = await win.webContents.executeJavaScript(`(async () => {
    const base = { name: "Smoke Show S01 E01", downloadPath: ${JSON.stringify(dir)} };
    const cases = {
      badUrl: { ...base, m3u8Url: "not-a-url" },
      noFolder: { ...base, m3u8Url: "https://example.test/x.m3u8", downloadPath: "" },
      goneFolder: { ...base, m3u8Url: "https://example.test/x.m3u8", downloadPath: ${JSON.stringify(path.join(workDir, "missing"))} },
      noName: { ...base, name: "", m3u8Url: "https://example.test/x.m3u8" },
    };
    const out = {};
    for (const [key, payload] of Object.entries(cases)) {
      try {
        const res = await window.electron.startDownload(payload);
        out[key] = res?.ok === false && typeof res.error === "string" ? "refused" : "accepted";
      } catch (error) {
        out[key] = "threw: " + error.message;
      }
    }
    return out;
  })()`);
  for (const [key, value] of Object.entries(refusals)) {
    if (value !== "refused") {
      console.error(`A bad request was not refused cleanly (${key}): ${value}`);
      app.exit(1);
      return;
    }
  }

  const outcome = await win.webContents.executeJavaScript(`(async () => {
    const events = [];
    window.electron.onDownloadProgress((update) => events.push(update));
    const started = await window.electron.startDownload({
      m3u8Url: ${JSON.stringify(`${server.url}/playlist.m3u8`)},
      name: "Smoke Show S01 E01",
      downloadPath: ${JSON.stringify(dir)},
      mediaId: 7,
      mediaType: "tv",
      season: 1,
      episode: 1,
      subtitles: [{ url: ${JSON.stringify(`${server.url}/arabic.srt`)}, lang: "ar", name: "Arabic.srt" }],
    });
    if (!started.ok) return { started, events: events.length };
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      const list = await window.electron.getDownloads();
      const entry = list.find((item) => item.id === started.id);
      if (entry && entry.status !== "downloading") {
        return { started, entry, events: events.length, files: await window.electron.scanDirectory(${JSON.stringify(dir)}) };
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    return { started, timeout: true, events: events.length };
  })()`);

  const fail = (message) => {
    console.error(message);
    console.error(JSON.stringify(outcome, null, 2));
    app.exit(1);
  };

  if (!outcome.started?.ok) return fail("The download did not start");
  if (outcome.timeout) return fail("The download never finished");
  const { entry } = outcome;
  if (entry.status !== "completed") return fail(`The download ended as ${entry.status}: ${entry.lastMessage}`);
  if (!entry.filePath || !fs.existsSync(entry.filePath)) return fail("No file on disk");
  const size = fs.statSync(entry.filePath).size;
  if (!/\.(ts|mp4)$/.test(entry.filePath)) return fail(`Unexpected container: ${entry.filePath}`);
  if (path.extname(entry.filePath) === ".ts" && size !== server.bytes) {
    return fail(`Expected ${server.bytes} bytes, found ${size}`);
  }
  if (outcome.events < 1) return fail("No progress events reached the renderer");
  const subtitles = entry.subtitlePaths || [];
  if (subtitles.length !== 1 || !fs.existsSync(subtitles[0].path)) {
    return fail("The subtitle was not saved next to the video");
  }
  if (!/Smoke Show S01 E01\.ar\.srt$/.test(subtitles[0].path)) {
    return fail(`Unexpected subtitle name: ${subtitles[0].path}`);
  }
  console.log(
    `download smoke: ${path.basename(entry.filePath)} ${size} bytes, subtitle ${path.basename(subtitles[0].path)}, ${outcome.events} progress events`,
  );
  app.exit(0);
}

app.whenReady().then(main).catch((error) => {
  console.error(error);
  app.exit(1);
});
