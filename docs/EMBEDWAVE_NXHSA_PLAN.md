# EmbedWave / nxsha — implementation plan for a native source resolver

Date: 2026-12-11. Branch `feat/player-sources`.
Status: analysis + plan only. The only repository change is this document.

> **Implemented (2026-12-11).** Phase A and Phase B are in the tree:
> `src/ipc/embedwave.js` (resolver), `embedwaveNative` in
> `src/utils/playerSources.mjs`, the picker in
> `src/components/EmbedwaveSourcePicker.jsx`, the IPC bridge and the blocklist
> entry. Phase C (time-to-first-byte ranking) was not built. Two deviations from
> the plan are documented in `docs/SOURCES_REPORT.md` §1.6: providers marked
> `web_support: false` stay in the catalog (the filter would leave 13 providers
> and hide both `k4khdhub` ones, against acceptance criteria 1 and 2), and a
> provider that merely has nothing for a title is cached for that title instead
> of being cooled down globally.
Probes ran from `/tmp/opencode/ew` (EmbedWave) and `/tmp/opencode/ntg` (NontonGo);
nothing in `src/` was touched.

Evidence tags: **VERIFIED** = request executed today, output quoted;
**CODE** = read from the shipped bundle or from this repository;
**UNVERIFIED** = not confirmed, reason given.

Egress IP during the audit: `149.200.236.182`.

---

## 0. Decision

Build a **native resolver** for `web.nxsha.app` and play its streams in the app's
own player. Keep the provider's web player only as an explicit last-resort
fallback. Do **not** invest in automating `embedwave.cc` itself.

Four facts drive the decision:

1. **The wrapper is dead weight.** `embedwave.cc` renders the same
   `web.nxsha.app` iframe no matter what you send. **VERIFIED**: three requests
   with `?server=nxsha`, `?server=cinesrc`, `?server=videasy` and one with
   `disable_app_ad/autoplay/muted` all produced exactly
   `<iframe src="https://web.nxsha.app/embed/tv/1396/1/1?server=AwsPly-[Multi-Lang]">`.
   The repository currently documents a `server=` option for this provider
   (`docs/SOURCES_REPORT.md`, line 83, and `docs/sub-reborts/Global-embed-provider-sweep.md`, section D);
   that option no longer reaches the iframe. **VERIFIED**.
2. **The real API is open and decryptable.** `web.nxsha.app` exposes
   `/api/servers`, `/api/sources`, `/api/subtitles`, `/api/introdb`. Payloads are
   AES-CBC with a constant key printed in the bundle. No auth, no token, no
   captcha. We decrypted live responses from plain Node. **VERIFIED**.
3. **Per-file metadata exists but the player hides it.** Every source comes with
   a `label` that carries resolution, audio language, release type and file size
   (`Original Audio : 1080p - [NX]`, `HubCloud 10Gbps | 1080p | 1.72 GB | WEB-DL`).
   The player's own picker shows only the provider name and a meaningless
   "Ready". **VERIFIED**.
4. **The player's source choice is wrong by design.** It sorts sources by
   language match only and then plays `sources[0]`. For `tmdb 1396` on Mahalala
   that first entry is **360p** while 480/720/1080 sit behind it. **VERIFIED**
   (payload), **CODE** (`cE(g[0])` in chunk `1-etb33u21aow.js`).

For NontonGo (`nontongo.win`) the same approach **does not apply**; see §10. It
is a wrapper of other players and adds no coverage the app does not already
have.

---

## 1. What the three backends actually are

| Backend  | Host                 | State today                                               | Action                          |
| -------- | -------------------- | --------------------------------------------------------- | ------------------------------- |
| Multi HD | `web.nxsha.app`      | alive, 30 provider rows, direct HLS/MP4                   | **native resolver**             |
| Cinesrc  | `cinesrc.st`         | alive behind DDoS-Guard, own ad scripts (`a.cineflix.st`) | keep as webview, do not resolve |
| 4K       | `player.videasy.net` | **dead**: 301 → `player.videasy.to` → DNS failure         | hide from the picker            |

**VERIFIED** for all three. `embedwave.cc` itself is a 9 KB Next.js page whose
only job is to build one iframe; it contributes no data.

---

## 2. The nxsha API contract

Base: `https://web.nxsha.app`. All payloads travel in a `q` query parameter.

### 2.1 Crypto

CryptoJS-compatible, OpenSSL `Salted__` envelope, AES-256-CBC, MD5 KDF, then
base64url without padding.

```
passphrase = 38c8cd65d781936f4b9fe1fd985234fd7335699855051abf76ea3493bcfc0120
```

The key is a plain string constant in module `41159` of chunk
`197496yk8t8dn.js`. **VERIFIED** — decrypt of server responses succeeds with it.

Requests add `_req_ts` and `_req_salt`; responses may echo them. The server does
not reject our own timestamps or missing salt (a foreign IP and a bare Node
client worked). **VERIFIED**.

### 2.2 Endpoints

```
GET  /api/servers?q=AES({tmdbId, imdb_id, type, season, episode})
GET  /api/sources?q=AES({ex_lang, provider, tmdbId, imdb_id, type, season, episode})
POST /api/sources   body {q, cookie}        // providers that need a Febbox cookie
GET  /api/subtitles?q=AES({tmdbId, type, season, episode})
GET  /api/introdb?imdb_id=&season=&episode=  // intro/credits timings, plain JSON
```

`/api/servers`, `/api/sources` and `/api/subtitles` are wrapped as
`{"_hash": "U2FsdGVkX1..."}`; decrypt and `JSON.parse`. No
`Access-Control-Allow-Origin` on the responses, so calls must come from the
main process (which is what this plan does). **VERIFIED**.

`/api/introdb` and the `POST /api/sources` variant are **CODE** only: the bundle
calls them that way; this audit did not exercise them.

### 2.3 `/api/servers` row shape

```json
{
  "id": 3,
  "name": "CastVid",
  "scraper": "castle",
  "position": 2,
  "high_priority": 2,
  "quality": "HD/SD/FHD",
  "country": "in",
  "status": "online",
  "web_support": true,
  "dl_support": false,
  "types": ["movie", "tv"],
  "isDisable": false,
  "flagImg": "https://flagsapi.com/IN/flat/64.png"
}
```

30 rows come back for `239385`. `status` is a static "online"; the server never
probes. One row (`em-8`, VidHindi) is a local-embed definition: it carries only
`scraper`, `name`, `web_support` and `quality`, with no position, priority or
country, and the client ships its own copy of it. The client then appends seven
more local embeds (`em-sc`, `em-1`, `em-2`, `em-3`, `em-4`, `em-6`, `em-7`).
**CODE + VERIFIED**.

`quality` is a _capability range_ for the provider, not a per-file value. Do not
show it as the file's resolution.

### 2.4 `/api/sources` row shape

```json
{
  "id": "castle-1",
  "provider": "castle",
  "url": "https://catflix.example/stream/.../1/master.m3u8",
  "org_uri": "https://catflix.example/stream/.../1/master.m3u8",
  "headers": {},
  "quality": "[English] - HD 720P",
  "label": "[English] - HD 720P",
  "isEmbed": false,
  "type": "hls"
}
```

Failure shape (**VERIFIED**):

```json
{ "sources": null, "error": "External API returned 404" }
```

Other observed failures: `febbox_cookie_required` (Xuhd), plain timeouts
(Mahalala, > 8 s). For `239385 S1E7` the split over 30 providers was
10 with sources, 18 × `External API returned 404`, 1 cookie-gated, 1 timeout.

`headers` was `{}` in every sample. Referer rules must be policy, not payload
(§5.3).

### 2.5 Label vocabulary

Observed across providers (parse these; do not assume a schema):

```
Original Audio : 360p - [NX]          Original Audio : 1080p - [NX]
Arabic sub : 480p - [NX]              [English] - HD 720P        [OST] - SD 480P
HubCloud 10Gbps | 1080p | 1.72 GB | WEB-DL
HubCloud | 1080p | 11.4 GB | BluRay | Hindi | English | x264
Purstream · pulse · 4K · VOSTFR       hguider | 1080P       1080p
```

Fields worth extracting: resolution (`(\d{3,4})p`, `4K`, `HD`, `SD`), size
(`([\d.]+)\s*(GB|MB)`), audio language (`Original Audio`, `OST`, `[Hindi]`,
`[English]`, `Multi`, `VOSTFR`), release (`WEB-DL`, `BluRay`, `HDR`, `HEVC`,
`x264/x265`, `10Bit`).

---

## 3. Why the provider's own picker cannot be improved in place

- **"Ready" is not a probe.** The badge mirrors `status` from `/api/servers`,
  which is always `online`. "Failed" appears only after a click fails. **CODE**.
- **Ordering is a hard-coded priority.** `high_priority` (0…65 in this catalog,
  ascending) decides the list; there is no latency or throughput measurement
  anywhere. **CODE**.
- **Quality is ignored when auto-selecting.** `j()` scores sources by preferred
  language and `cE(g[0])` takes the first. **CODE**, and the 1396 payload shows
  the consequence (**VERIFIED**: first Mahalala source is 360p).
- **URL parameters cannot fix it.** `server=`/`one_server=` can pin a _provider_,
  `language=` can bias audio, `disable_app_ad` / `disable_dl_button` hide chrome,
  but nothing selects a resolution. **CODE**.

So the only way to get "all servers, quality visible, fastest first, choice
remembered" is to own the source list. That is the resolver.

---

## 4. What we must copy vs. avoid

Copy from the provider:

- its provider catalog and its resolver work (the expensive part),
- its labels (already contain what the UI needs),
- its fallback discipline (try provider, then next).

Avoid:

- `status: online` as truth,
- `sources[0]`,
- nested embeds (`isEmbed: true`) inside the app's player. They produce a
  "player inside player" and are the origin of the `Please disable sandbox`
  screen. **VERIFIED** from the bundle: each `em-*` entry is a third-party iframe
  (`111movies`, `vidfast`, `vidnest`, `videasy`, `moviesapi`, `screenscape`),
  and `embedwave.cc` wraps the whole player in
  `sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-presentation"`,
  which denies popups. That sandbox is the most likely trigger for the message
  (inference: the message text is observed, its cause is not proven).

---

## 5. Ads, sandbox and what is already handled

### 5.1 Already blocked by this app

`index.js:118` blocks `llvpn.com`, and the list also blocks
`google-analytics.com`, `googletagmanager.com`, `doubleclick.net`. The Monetag
bundle the player injects is `https://llvpn.com/tag.min.js`, zone `11831380`,
plus GA `G-YNN71SNFHK`. **VERIFIED** (bundle) and **CODE** (blocklist). So the
remaining in-app ad surface is _not_ Monetag.

### 5.2 What the user actually sees

- **The "Get the Nxsha App / Install" banner**: an in-player promo, hidden with
  `?disable_app_ad=true`. **CODE**.
- **The Download button**: hidden with `?disable_dl_button=true`. **CODE**.
- **Nested `em-*` players**: each has its own ads and its own popups. The popup
  is denied by `webviewGuard`, the ads are not necessarily on the blocklist.
- **Popunder** `https://hai8g.com/4/11989725`: gated by a flag that the bundle
  reads and then discards (`window.localStorage.getItem(X), bl(!1)`), so it is
  effectively off. Still worth adding to `BLOCKED_HOSTS`. **CODE**.

### 5.3 Stream headers

- HLS from `castle` returns **403** without `Referer`; **200** with
  `Referer: https://web.nxsha.app/` (or the matching `Origin`). Any other referer
  also 403s. **VERIFIED**.
- The Mahalala MP4 host returns `Access-Control-Allow-Origin: *`,
  `Accept-Ranges: bytes`. Sample: 1080p, `content-length: 134884311`.
  **VERIFIED** for that host only; the other MP4 hosts were not checked.
- The app already records playback headers for captured `.m3u8` requests
  (`index.js:526`, `rememberStreamMeta`), but a native resolver never goes
  through the webview. The resolver must set the referer itself, per provider,
  and pass it as `headers` to the local player.

---

## 6. Measurements used for ranking design

`239385` (_The Manipulated_) S1E7 — the episode in the user's screenshots.
30 providers, one pass, 8 s cap, concurrency 5. **VERIFIED** (2026-12-11).

| Provider                                | resolve           | sources | best label                                                       |
| --------------------------------------- | ----------------- | ------- | ---------------------------------------------------------------- |
| 4k-Hublink                              | 207 ms            | 10      | `HubCloud · 1080p · 1.72 GB · WEB-DL` (and `4K · 4.98 GB · HDR`) |
| 4k-Hub                                  | 207 ms            | 5       | `HubCloud 10Gbps · 1080p · 1.72 GB` (and `4K · 3.13 GB`)         |
| CastVid                                 | 2157 ms           | 2       | `[OST] - HD 720P` / `[OST] - SD 480P`                            |
| Nitro                                   | 1696 ms           | 1       | `hguider · 1080P`                                                |
| PureWave                                | 1227 ms           | 1       | `Purstream · pulse · 4K · VOSTFR`                                |
| MovOne                                  | 409 ms            | 1       | `1080p`                                                          |
| Vixo / Icemango / VidHindi / Multi-bill | 87–246 ms         | 1 each  | label is just the provider/stream name, no resolution            |
| Mahalala                                | **> 8 s timeout** | —       | — (cold calls took 14.9 s on 1396)                               |
| 18 providers                            | 86–5121 ms        | 0       | `External API returned 404`                                      |
| Xuhd                                    | 86 ms             | 0       | `febbox_cookie_required`                                         |

Provider labels use `|` as the separator; it is shown here as `·` so the table
stays readable. The parser must accept both.

Two conclusions for the plan:

- **Do not trust the provider order.** The fast ones here are `hdhub4u` family at
  ~200 ms; the slowest is the one the player lists first.
- **Latency is volatile per call** (Mahalala: 139 ms warm, 14.9 s cold, > 8 s
  timeout on another title). Ranking must use an EWMA per provider and a hard
  per-provider timeout, not one measurement.

Second title, `1396` S1E1: Mahalala returned **27** sources in 139 ms, first
label `Original Audio : 360p - [NX]`; Castle returned 4 sources in 2.0 s
(`[Hindi] - HD 720P`, `[English] - HD 720P`, `[Hindi] - SD 480P`, …); AwsPly
returned 2 (`Hindi`, `English`). **VERIFIED**.

---

## 7. Implementation plan

Three phases. Phase A is independent of the rest and can ship alone.

### Phase A — stop the bleeding in the webview (≈1 hour)

Scope is configuration, no new module.

1. `src/utils/playerSources.mjs:381` — retarget the `embedwave` entry:
   - `movieUrl: (id) => "https://web.nxsha.app/embed/movie/${id}?server=awsply&disable_app_ad=true&disable_dl_button=true&autoplay=1"`
   - `tvUrl: (id, s, e) => "https://web.nxsha.app/embed/tv/${id}/${s}/${e}?server=awsply&disable_app_ad=true&disable_dl_button=true&autoplay=1"`
   - add `noSandbox: true` (precedent: `bingeapi`, same file), otherwise the
     provider's inner sandbox stays and `em-*` embeds keep failing.
2. Drop `videasy` (4K) from anything user-visible; it is DNS-dead.
3. `index.js` blocklist: add `*://hai8g.com/*` and `*://*.hai8g.com/*`.
4. Note in `docs/SOURCES_REPORT.md` that the `server=nxsha|cinesrc|videasy`
   parameter on `embedwave.cc` no longer works; the wrapper always renders nxsha.

The `server=awsply` pin and the two `disable_*` flags are code-read only; check
them once in the running app before closing Phase A. If `server=` does nothing,
`?one_server=true` is the fallback (it filters the list rather than reordering
it), and the promo flags are independent of it.

Do not mistake this for a real default: any static `server=` is only as good as
that provider's coverage for the title, and `one_server=true` removes the
player's own fallback. Choosing a provider per title is Phase B.

Expected gain: no promo banner, no download button, no sandbox error on the
nxsha path, honest docs. It does **not** give quality data or persistence —
that is Phase B.

### Phase B — native resolver (1–2 days)

#### B.1 New module `src/ipc/embedwave.js`

Mirror the shape of `src/ipc/arabicSources.js` (a factory exporting
`resolveEmbedwaveSource(args, context)` and a `registerEmbedwaveIpc(ipcMain, ctx)`
function). Keep it dependency-free: `node:crypto` and `fetch` are enough.

```js
// crypto: CryptoJS/OpenSSL envelope, AES-256-CBC, MD5 KDF
const KEY_DEFAULT = "38c8cd65d781936f4b9fe1fd985234fd7335699855051abf76ea3493bcfc0120";

function encrypt(obj)        // JSON -> "Salted__"+salt+ct -> base64url, adds _req_ts/_req_salt
function decrypt(b64url)     // strips _req_ts/_req_salt, returns object; never throws to caller
async function api(path, payload, { timeoutMs = 4000 } = {})
  // GET `${BASE}${path}?q=${encodeURIComponent(encrypt(payload))}`
  // headers: User-Agent (Chrome), Referer/Origin "https://web.nxsha.app/"
  // unwrap {_hash} -> decrypt; return {ok, data} | {ok:false, error}
```

Hard rules:

- key stays in the main process; the renderer never sees crypto;
- every outbound URL validated with `assertPublicUrl` from
  `src/ipc/arabicHttp.js:54` (exported at line 320) before anything is handed to
  playback;
- response body capped (e.g. 2 MB) and `JSON.parse` wrapped;
- no `eval`, no remote scripts.

#### B.2 Two resolver entry points

```js
// 1) catalog: providers for a title
{ type, tmdbId, imdbId, season, episode }
  -> { ok, providers: [{ id, name, scraper, country, qualityCap, webSupport, dlSupport }] }

// 2) sources: one provider
{ type, tmdbId, imdbId, season, episode, provider, cookie? }
  -> { ok, sources: [{ url, type, label, resolution, sizeGB, audio, tags, isEmbed, referer }] }
```

`providers` is `servers[]` filtered by `!isDisable`, `web_support !== false`,
`scraper !== "showbox-online"`, sorted by `high_priority`, with local `em-*`
entries removed from the default list (they are embeds, not streams).

`sources` is normalized: parse `label` into
`{resolution, sizeGB, audio[], tags[]}` (§2.5), attach the provider-level
`referer` policy, drop `isEmbed: true` from the default list, and sort by the
score in B.4.

#### B.3 Latency + health

- per-provider EWMA of resolve time (start 1.5 s, α = 0.3), stored in memory and
  persisted through `storage` so it survives a restart;
- negative result → `cooldownUntil = now + 10 min`, cleared on success;
- hard timeout per provider 4 s, concurrency 6, whole-catalog budget 6 s; the
  picker paints as results arrive instead of waiting for the slowest.

#### B.4 Ranking

```js
score =
  1000 * resolutionRank + // 2160:5 1080:4 720:3 480:2 360:1 unknown:0
  100 * audioMatch + // user's preferred audio language, or "original"
  20 * tagScore + // BluRay 6, WEB-DL 5, HDR 4, HEVC 3, 10Bit 2
  min(sizeGB, 5) -
  min(latencyMs / 1000, 4);
```

Tie-breakers: pinned provider, then `high_priority`, then shorter label.
`tagScore` is the highest tier present, not a sum (a `BluRay HDR HEVC` label must
not outrank 4K by stacking). `audioMatch` for "original" treats
`Original Audio`, `OST`, `Multi` as matches; `VOSTFR` is a subtitle marker, not
a match.

#### B.5 Pinning

- key: `preferredServerKey("embedwave", mediaKey)` from
  `src/utils/sourceServers.mjs` (already `source:title`, so it carries to the
  next episode but not to another show); persistence goes through
  `src/utils/sourceServerStore.js`, the same store the BingeAPI pin uses;
- value: `{ provider, resolution, audio }`;
- on resolve: pinned provider first; if it fails or has no matching source
  within 4 s, fall through the ranked list and keep the pin (the provider may be
  in a temporary cooldown);
- expose the current choice in the picker as a checkbox ("remember for this
  show"), default on.

#### B.6 Renderer wiring

- `src/utils/playerSources.mjs`: add `embedwaveNative` with
  `group: "foreign"`, `async: true`, `resolver: "embedwave"`, `noDownload: true`,
  `supportsProgress: true`, `skipResetGuard: true`, `movieUrl/tvUrl` returning
  the home URL (same shape as `arabicSource()` at line 56). Keep the existing
  webview entry as a distinct, last-resort picker item ("EmbedWave (web)"), or
  disable it once the native path clears the acceptance list in §8.
- **The gate is hard-coded.** `sourceIsTitleResolved` (same file, line 686)
  returns `resolver === "arabic"`. The pages branch on it, so a new resolver id
  is invisible until that helper accepts both:
  `["arabic", "embedwave"].includes(resolver)`. Call sites that must keep
  working: `TVPage.jsx:865, 898, 1005, 2326, 2369, 2752` and
  `MoviePage.jsx:531, 554, 660, 1395, 1438, 1614`.
- `src/utils/arabicSourceFlow.js`: reuse `startLocalPlayer({ url, kind, headers,
qualities, startTime })`. `kind` is only `"m3u8"` or `"mp4"`;
  `qualities` accepts at most **8** entries of `{label, url}`
  (`src/ipc/arabicPlayer.js:467`) — feed it the top 8 sources of the chosen
  provider so the existing in-player quality menu appears for free.
- IPC bridge: `preload.js:78` exposes `resolveArabicSource`; add
  `resolveEmbedwaveSource: (args) => ipcRenderer.invoke("resolve-embedwave-source", args)`
  next to it, register `ipcMain.handle("resolve-embedwave-source")` beside
  `resolve-arabic-source` (`src/ipc/arabicSources.js:1738`), and let the new flow
  call it (`MoviePage.jsx:576` and the TV twin call `resolveArabicFlow` today;
  either branch there or make `resolveArabicFlow` dispatch on the source's
  `resolver` field — one place instead of two).
- `src/pages/MoviePage.jsx` / `src/pages/TVPage.jsx`: add the provider picker
  branch (provider list → source list) next to the existing Arabic picker. No new
  modal component is required; the existing list can render two levels.

#### B.7 Referer policy

`headers: { Referer: "https://web.nxsha.app/", Origin: "https://web.nxsha.app/" }`
for `castle`. `mahalala`'s MP4 host accepts a foreign origin (tested), so it
needs no override; `awsind` was not tested. Keep the table in the module and let
a per-provider override win. **UNVERIFIED** for every provider except `castle`
and `mahalala`; test each once and record it in the table.

### Phase C — ranking from real data (½ day, optional)

- record time-to-first-byte of the chosen manifest per provider, not just the
  API resolve time;
- surface it in the picker: `1080p · 210ms · WEB-DL`;
- auto mode: pinned → best score; if playback stalls twice on the same provider,
  offer the next one and mark it.

---

## 8. Acceptance criteria

Criteria 1–4 and 10 run without a browser; 5–9 are checked in the app.

| #   | Check                                                                                                                                                |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `resolveEmbedwaveSource({type:"tv",tmdbId:239385,season:1,episode:7})` returns ≥ 20 providers and no `em-*` entries.                                 |
| 2   | For the same title, `provider:"k4khdhub"` and `"k4khdhub-direct"` return 5 and 10 sources; labels parse to 1080p/4K with sizes.                      |
| 3   | Auto-pick for `239385 S1E7` is 1080p or 4K, never 360p, even when the provider labels start at 360p.                                                 |
| 4   | `provider:"mahalala"` on `1396 S1E1` returns 27 sources; the player opens the best-scored one, and the in-player quality menu lists 8 entries.       |
| 5   | A refused referer (`castle` with a foreign referer) is retried once with the provider referer, then fails soft with a message, never a blank player. |
| 6   | Pin: pick provider X + 1080p on E7, open E8 → resolver asks X first; removing the pin restores auto.                                                 |
| 7   | A provider in cooldown is not called again for 10 min; the picker shows "unavailable".                                                               |
| 8   | No request leaves the app to `llvpn.com`, `hai8g.com`, or any `em-*` host during resolve + playback.                                                 |
| 9   | The renderer can never import the crypto: `node:crypto` usage exists only under `src/ipc/`.                                                          |
| 10  | Unit tests use captured payload fixtures (no network) and cover: decrypt, encrypt round-trip, label parser, score, pin, cooldown.                    |

Existing test entry: `npm test` → `test/run.mjs`.

---

## 9. Risks and mitigations

| Risk                            | Impact                   | Mitigation                                                                                                                                      |
| ------------------------------- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| AES key rotates                 | total break for `/api/*` | read the key from the bundle at startup (fetch `197496yk8t8dn.js`, regex `let c="([0-9a-f]{64})"`), cache it, fall back to the shipped constant |
| Provider list/params change     | partial break            | resolver returns structured errors; webview fallback stays                                                                                      |
| Provider dead / 404             | wasted latency           | negative cache + cooldown + parallel resolve                                                                                                    |
| Signed URLs expire (~24 h)      | playback fails later     | never persist stream URLs; re-resolve on play                                                                                                   |
| Referer gating differs per host | 403                      | per-provider header table, test once                                                                                                            |
| `em-*` embeds re-added          | sandbox errors return    | filter `isEmbed` in the resolver and keep them behind an explicit "open in webview" action                                                      |
| ToS / takedown                  | legal                    | the app already links third parties; keep the resolver opt-in per source and document the dependency                                            |

---

## 10. NontonGo (`nontongo.win`) — separate finding

Short version: **nothing to harvest.** Unlike nxsha it has no API, no JSON
config, no encryption and no direct streams. It is an iframe wrapper around
other players, and its only live server is one the app already ships.

### 10.1 Structure (**VERIFIED**)

`GET https://nontongo.win/embed/tv/1396/1/1` → 133 KB PHP page,
`X-Frame-Options: ALLOWALL`, `CSP frame-ancestors *`, and **three**
`/watch/<token>` links. Each watch page loads one iframe:

| #   | watch page loads                                                                                                                                               | Live status 2026-12-11 |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| 1   | `https://nontongo.win/stream/tv_upcloud/viewtv.php?id=…` → that page loads `https://vidnest.fun/tv/1396/1/1?servericon=hide&prevepisode=hide&nextepisode=hide` | **200** (two hops)     |
| 2   | `https://nontongo.win/01aus/load.php?id=…`                                                                                                                     | **502** (16-byte body) |
| 3   | `https://usa.nontongo.win/embed/tv/1396/1/1?autoplay=true` (its own mirror)                                                                                    | **504** (16-byte body) |

Anime route: `/anime/{anilistId}/{ep}/play` → `animemax-go3.php?id=…` → yet
another embed. Ads: `https://llvpn.com/tag.min.js` (already blocked here) plus
`disable-devtool` from jsDelivr.

### 10.2 Why the nxsha trick does not transfer

- no `/api/*`; the server output is HTML with tokens, not data;
- the "servers" are three different hosts, not a catalog;
- the one working path terminates in `vidnest.fun`, which is **already** a
  first-class source in this repo (`src/utils/playerSources.mjs:275`), so
  NontonGo duplicates coverage rather than extending it;
- the remaining two servers are dead right now (502/504).

### 10.3 Recommendation

1. Keep `nontongo` only as a compatibility alias, or remove it. If kept, fix its
   note in `docs/SOURCES_REPORT.md` ("3 servers" → 1 live, and that one is
   VidNest).
2. Do **not** build a resolver for it.
3. If VidNest itself is ever worth resolving natively, that is a separate job:
   its page is a Next.js bundle and would need the same treatment as nxsha. Not
   now — it already plays inside the webview.

---

## 11. Documentation to update

- `docs/SOURCES_REPORT.md` — EmbedWave row (line 83): the `server=` parameter is
  not forwarded anymore; the 4K backend is dead; NontonGo server count.
- `docs/sub-reborts/Global-embed-provider-sweep.md` — section D (EmbedWave) and
  the NontonGo rows.
- `docs/SOURCES_AUDIT_REPORT.md` — only if the source picker changes shape.

---

## 12. Confidence ledger

What the implementing agent can rely on without re-probing:

**Verified by execution (2026-12-11)**

- `/api/servers`, `/api/sources`, `/api/subtitles` answer 200 from a plain Node
  client with the constant AES key; responses decrypt.
- `embedwave.cc` ignores `server=`, `autoplay`, `muted`, `disable_*`; every
  combination renders `web.nxsha.app/...?server=AwsPly-[Multi-Lang]`.
- `player.videasy.net` → 301 → `videasy.to` (DNS failure).
- 30 provider rows for `239385`; 10 with sources, 18 × 404, 1 cookie-gated,
  1 timeout.
- `castle` HLS: 403 without `Referer: https://web.nxsha.app/`, 200 with it, 403
  with a foreign referer.
- Mahalala 1080p MP4: `ACAO: *`, `Accept-Ranges: bytes`,
  `content-length: 134884311`.
- NontonGo: 133 KB PHP embed page, 3 `/watch` tokens, servers at 200 / 502 / 504;
  the live one loads `vidnest.fun`.

**Code-read only (must be exercised once in the app during Phase A)**

- `?server=<provider-name>` reorders the provider list, and
  `?one_server=true` hides the others (`1-etb33u21aow.js`, module 43289).
- `sources[0]` is selected after a language-only sort.
- `disable_app_ad` and `disable_dl_button` hide the promo and the download button.

**Not verified (do not design around it)**

- the second hop for `4k-*` sources: the payload `url` is a
  `pixel.hubcloud.mov/?id=…` HTML page, not media;
- whether `cinesrc.st` exposes a usable API behind DDoS-Guard;
- per-host CORS/Referer rules for every provider except `castle` and Mahalala;
- `_req_ts`/`_req_salt` acceptance under sustained load.

If any item in the middle block fails when exercised, the fallback is the
webview path from Phase A; nothing in Phase B depends on it.

---

## Appendix A — reproduce a resolve

```bash
cd /tmp/opencode/ew
node - <<'EOF'
import crypto from "node:crypto";
const KEY = "38c8cd65d781936f4b9fe1fd985234fd7335699855051abf76ea3493bcfc0120";
const kdf = (p, s) => { let d = Buffer.alloc(0), x = Buffer.alloc(0);
  while (d.length < 48) { x = crypto.createHash("md5").update(Buffer.concat([x, Buffer.from(p), s])).digest(); d = Buffer.concat([d, x]); }
  return { key: d.subarray(0, 32), iv: d.subarray(32, 48) }; };
const enc = (o) => { const s = crypto.randomBytes(8); const { key, iv } = kdf(KEY, s);
  const c = crypto.createCipheriv("aes-256-cbc", key, iv);
  return Buffer.concat([Buffer.from("Salted__"), s, c.update(JSON.stringify(o), "utf8"), c.final()])
    .toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, ""); };
const dec = (b) => { const x = Buffer.from(String(b).replace(/-/g, "+").replace(/_/g, "/"), "base64");
  const s = x.subarray(8, 16); const { key, iv } = kdf(KEY, s);
  const d = crypto.createDecipheriv("aes-256-cbc", key, iv);
  return JSON.parse(Buffer.concat([d.update(x.subarray(16)), d.final()]).toString()); };
const H = { "user-agent": "Mozilla/5.0", referer: "https://web.nxsha.app/", origin: "https://web.nxsha.app" };
const p = { ex_lang: false, provider: "k4khdhub-direct", tmdbId: "239385", imdb_id: "", type: "tv", season: 1, episode: 7 };
const r = await fetch(`https://web.nxsha.app/api/sources?q=${encodeURIComponent(enc(p))}`, { headers: H });
const j = await r.json();
console.log(JSON.stringify(dec(j._hash), null, 1));
EOF
```

## Appendix B — notes that must not be lost

- `embedwave.cc` ignores every query parameter we tried. Do not build on it.
- `CastVid` (`castle`) HLS: 403 without `Referer: https://web.nxsha.app/`.
- `4k-*` providers return hubcloud HTML pages, not media, for their mp4 entries;
  the player resolves a second hop. **UNVERIFIED** end to end — if the resolver
  hits that shape, mark the source `needsResolve: true` and either implement the
  hop or drop it from the default list.
- `/api/subtitles` returned `[]` for `1396 S1E1` and `550`; subtitles for these
  titles come from the stream or not at all. Do not promise a subtitle list.
- Provider `status` is not health. Treat it as a static string.
