# Streambert — Independent Audit of the Source Layer (Global + Arabic)

Artwork normalization uses brand names rather than equating network IDs with
provider IDs. Availability queries retain the selected region and service IDs.

**Detail row (2026-12-15).** The row under a title's genres is the production
company list, from the title endpoint, for films and series alike. The earlier
network and watch-provider records were dropped from the cache instead of being
reused under the new key, so a page cannot show a broadcaster as the studio.

Poster genres use existing title data, including saved genre IDs. Sidebar
visibility is a local watchlist attribute and does not affect source selection.

**Regional availability audit.** A missing local result previously fell back
to the US and could persist across region changes. Film provider records now
include the region in the cache key and only display that region's response.
Transient failures no longer create week-long negative cache entries.

**Astra follow-up (2026-12-13, code audit).** The previous assumption that the
local player was never injected twice was incorrect: Movie and TV can mount it
in the same guest as external sources. The shared script checks the document
marker and removes its listeners on teardown. The Live TV empty state now
distinguishes filtered favourites from an empty collection and offers a way to
include failed attempts. This does not establish provider availability.

> **Second field report, 2026-12-12 (VERIFIED live).**
>
> **Live TV: what was the app and what was the provider.** NgoLiveTV's host
> (`tv.nontongo.win`) answered **HTTP 522** for `/api/sources`,
> `/api/channels?source=` and `/embed/channel/:n` during this session, so the
> guide could not load and no broadcaster's player could start — nothing in the
> app can fix that, and a channel that failed is hidden by the "Unblocked"
> filter for ten minutes, which is why the guide looked empty. The viewer's own
> playlist failed for a different reason, and that one was ours: the guest was
> pointed at the app's player page by changing its `src` before it was
> attached, which fails with `ERR_FAILED (-2)`. The guest is now attached blank
> and navigated once it exists. Verified in the assembled app: the channel
> plays (`readyState 4`, unpaused), and a real `premium-channels.m3u` sample
> answered 200 for the playlist and 206 for its segments.
>
> **Fullscreen could not be left.** The poll read a guest's fullscreen state as
> "any frame says so", and the frames the host had merely told "you are
> fullscreen" outvoted the frame that asked to leave. The newest transition now
> decides. Esc is handled inside the guest (the window is fullscreened by the
> app, so the browser never sees the key), and when the browser refuses to
> fullscreen the host element the window itself goes fullscreen instead of
> leaving the player enlarged inside a windowed app.
>
> **Skip shortcuts.** The guest-side script lived in the series page only and
> ran for async sources only; it is now shared and injected into every source,
> into the film page and into a broadcaster's Live TV player, and the host
> forwards Space / ← / → while the guest is not focused.
>
> **Field report, 2026-12-12 (VERIFIED live).** Three defects reported from
> the running app, each reproduced and fixed.
>
> **Arabic servers "not found".** Two independent causes, both confirmed
> against the live sites.
> - *FaselHD* serves its content under category-prefixed paths
>   (`/asian-series/`, `/asian-episodes/`) next to the plain ones, and its
>   search fragment links to them. The parser only accepted
>   `/(movies|episodes|seasons|series)/`, so **every** search returned zero
>   hits and the resolver reported "no playable stream" for titles the site
>   has. Its season list also numbered every season one too high (the title
>   block above the `window.location.href` script belongs to the previous
>   season); the ordinal is now read from the slug. Verified: `The Manipulated`
>   S1E8 resolves to its `/asian-episodes/…الحلقة-8` page, and `Breaking Bad`
>   S2E5 resolves through the hub to `…الموسم-الثاني-الحلقة-5`.
> - *Akwam* renders each episode twice and links it as `/episode/<id>` without
>   a slug. The parser required `/episode/<id>/`, so most series pages listed
>   only the one long-form link from a widget and the requested episode was
>   never found. Verified: `المال والبنون` S1E3 resolves to its watch page.
> - The systematic cause behind both: these sites index a show under the name
>   its own audience uses (5 320 of 5 734 Akwam series are Arabic-titled) and
>   the app only ever searched the TMDB English/original name. TMDB's
>   alternative titles for the Arabic-speaking markets are now fetched in the
>   renderer and used in a **second pass**, only when the first finds nothing.
>
> **BingeAPI fullscreen "does nothing".** `bingeapi.st` replaces every console
> method with a stub (`console.log` is `function(){}`), so the fullscreen
> bridge's console report never reached the app: the page's own state flipped
> (its icon changed) while the window stayed windowed. The signal now uses every
> console method, and the main process polls the frames' own state. Verified
> live: the player's `aria-label="Fullscreen"` button reports enter and exit
> with the console stubbed.
>
> **Custom IPTV playlists.** The viewer's own M3U (URL or a file chosen in the
> app's dialog) is now a third list with the same guide, filters and favourites.
> The stream URL never crosses the renderer boundary: a channel is played by
> `playlistId` + `key`, and the main process resolves it from the stored
> playlist. Verified with a playlist served from `127.0.0.1`: imported, parsed
> (country, groups, language, quality) and played through the app's own player
> page (`readyState 4`, clock advancing).
>
> **Follow-up (2026-12-11).** Native EmbedWave (`embedwaveNative`)
> remains separate from the explicit web fallback (`embedwave`). The windowed
> player keeps the resolved server and file visible after the controls fade;
> both are marked in the picker independently of the saved pin. Picker order
> is playable resolution first, then catalog response latency (not stream
> throughput), with explicit per-provider retries. Startup reports resolver
> progress and player startup; the shared app-owned player for Arabic streams
> and native EmbedWave uses the default red accent and shows buffering and
> available quality choices. A playback rejection does not trigger another
> EmbedWave sweep.
>
> **IPTV is a separate route.** It uses only NgoLiveTV's public `/api/sources`
> and `/api/channels?source=` for the catalog, and its official
> `/embed/channel/:n` in an isolated, in-memory guest. No protected-token
> extraction, generic playlist URL/API support, or hidden background playback.
> The guide filters by source/category, country, name search, status and audio
> language. Missing language tags are filled only by unambiguous IPTV-org
> channel/feed name and country matches; otherwise they stay unknown. Recently
> played channels are prioritized only after the visible video clock advances.
>
> The shared player page and the IPTV guest policy were later exercised in an
> isolated hidden-window Electron run: one public documentary embed played
> (`readyState 4`, unpaused) with its name plate matching the catalog row. That
> is not a full app-UI run and says nothing about other channels; catalog
> entries do not guarantee playback, and language metadata may be incomplete.
>
> **Where the provider's own subtitles come from (2026-12-11, VERIFIED live).**
> `/api/subtitles?q=AES({tmdbId, type, season, episode})` answers with one
> OpenSubtitles file per language (23 for `239385` S1E8, e.g.
> `https://dl.opensubtitles.org/en/download/src-api/vrf-…/file/…`), which is
> the list the provider's player shows. The app now fetches that list with the
> resolve and passes the tracks to its player; the download works without
> cookies, a key or a referer, and the file is a normal SRT.
>
> **Subtitles (2026-12-11).** The app's searched subtitles were ranked by
> provider match, human translation and downloads only; the release they were
> made for was never compared with the file on screen, which is what a
> ten-second offset usually is. Ranking now compares both release names
> (source family, resolution, cut) and says so in the list. The tracks a source
> ships for its own file are offered next to them and are in sync by
> construction.
>
> See `docs/SOURCES_REPORT.md` §§1.6, 3.5 and 6, and the earlier EmbedWave
> findings in `docs/EMBEDWAVE_NXHSA_PLAN.md`.

Original audit: 2026-12-10, branch `feat/player-sources`, working tree clean.
**No repository file was modified during the audit.** Every probe ran from `/tmp/opencode/`
and drove the app's own modules (`arabicHttp.js`, `arabicParsers.js`, `arabicMatch.js`,
`arabicTitle.js`, `arabicSources.js`) read-only, or used plain curl with a Chrome 131 UA.

Egress IP during the audit: `149.200.236.182`.

Evidence tags: **VERIFIED** = executed today, output quoted; **CODE** = source read;
**UNVERIFIED** = could not be confirmed (reason given).

---

## 0. Executive summary

The user's report is a matching problem, not a rendering problem. It has **two independent halves**:

**A. The Arabic tier.** Seven of the eight providers work or are recoverable, but **five are wired
to endpoints that no longer exist**, and the search layer throws away the right answer even when
it arrives. Today:

| Provider | Live status | What the app does | What actually works |
|---|---|---|---|
| Cinemana | ✅ alive | search page 1 only; raw CDN URL | search + **paginate**; play via the site's `/cinema-stream?url=` proxy |
| Akwam | ✅ alive | `/search?q=` (newest-first, not relevance) | **sitemap title index** (5 722 series, exact titles) |
| AlooyTV | ✅ alive | `GET /?s=` (ignored → homepage) | `GET /search?q=`; stream needs Referer + no-redirect |
| Wecima | moved | `wecima.sbs` dead (522); `/ajax/search-api.php` **404** | `wecima.energy` + nonce `admin-ajax` search |
| Mycima | moved | `window.MycimaLiveSearch` **gone** | `mycima.directory` + `POST /filtering/` |
| FaselHD | moved | stale domain; bare POST → **403** | `web121012x…` + homepage warm-up + throttle (429) |
| Lodynet | ✅ alive | PHP autocomplete endpoint; requires Vinovo | `/?s=` → `/search/<q>/`; servers are dynamic now |
| Shahid4u | moved | `/search?s=` **404** | `shahid4u.top` + `/?s=` → `/search/<q>/` |

**B. The global tier.** None of the 12 is dead. Two configuration bugs matter more than adding
providers: **the default source (Vidrift) is loaded inside a `sandbox` attribute that Vidrift's
own docs say breaks it**, and BingeAPI now has **13 servers, not 12** (Regulus 95 is missing).

### The five defects that produce "it jumps to another server"

1. **Page 1 only.** `arabicSources.js:347` hardcodes `page: "1"`. Cinemana reports
   `found=102` for `Breaking Bad`; page 1 opens with unrelated titles and carries only the newest
   few episodes, so the requested season is never in the pool.
2. **First query wins.** `searchAll()` (`:220-227`) returns the first non-empty result set and
   never tries the better query.
3. **Stale endpoints.** Five of eight providers moved or changed their search API (table above).
4. **Stream layer.** Cinemana is IP-bound (403); AlooyTV mislabels MP4 as `.jpg` and 302s to a
   decoy without a Referer; Lodynet lost Vinovo.
5. **Silent failover.** Every `{ok:false}` triggers `getNextSourceId()` in the renderer
   (`MoviePage.jsx:560-570`, `TVPage.jsx:913-923`), so the user sees a different server instead
   of a diagnosis.

### The two fixes that matter most (both proven today)

- **Cinemana stream** — wrap the resolved `.m3u8` in the site's own proxy:
  `https://cinamana.online/cinema-stream?url=<encoded>`. Verified: master 200 → variant 200
  (6228 segments) → segment 200 `video/mp2t`, 1.5 MB, MPEG-TS sync byte `0x47`. Direct: 403.
- **Akwam search** — use `sitemap/series-0.xml` + `movies-0/1.xml` (`<loc>` + `<image:title>`)
  instead of relevance search. 5 722 series, exact titles, season in the title.

---

## 1. Method

1. Read both reports and the whole source layer.
2. Ran the app's own `resolveArabicSource` end-to-end against 13 cases across 8 providers.
3. Probed each provider's search endpoint with 10 real titles, with pagination where supported,
   and compared the app's parsers against raw responses.
4. Re-verified a full search → stream path for Cinemana, Akwam, AlooyTV.
5. Independently swept the global embed tier: all 12 current URLs + 30 candidate providers,
   with curl (Chrome UA) and, where useful, the app's own HTTP layer.
6. Verified the HiAnime chain to a master playlist.
7. Two independent research passes (global providers, Arabic endpoints) cross-checked the above;
   their corrections are folded in and marked.

---

## 2. Arabic tier

### 2.1 The search mechanism — what is wrong and what is right

#### (a) Page 1 only — VERIFIED, CODE

```js
// arabicSources.js:347
{ action: "typesense_search", q: query, page: "1" },
```

Cinemana Typesense returns 48 hits per page with OR + typo tolerance. Live:

```
q="Breaking Bad"  found=102  page1=48
  page1[0] "فيلم Raygun: Breaking Badly مترجم"
  page1[1] "مسلسل The Bad Guys: Breaking In الموسم الثاني – الحلقة 10"
  … the first 11 rows are unrelated; rows 12+ are the newest Breaking Bad episodes (S5)
q="Breaking Bad" page=2
  page2[0] "مسلسل Breaking Bad الموسم الخامس – الحلقة 8"
```

Page 1 does contain a handful of Breaking Bad episodes further down (positions 12+), which is why
the matcher picks "الموسم الخامس – الحلقة 15" for an S1E1 request: it is the best *base* match
available. The resolver then reads the series index correctly — and dies at the CDN (2.3).

#### (b) First query wins — VERIFIED, CODE

`searchAll()` returns the first query that yields any hit. On Akwam, `"Breaking Bad"` returns 23
newest-first items (`Spa Weekend`, `Angel and the Badman`, …) and **Breaking Bad is not among
them**; the year-qualified query is never tried. On AlooyTV, `/?s=` returns the homepage (174
items) for every query, so every later query is suppressed.

#### (c) Season/episode markers: helpful as an extra query, never as the only one — VERIFIED

Merged evidence from both passes. The effect is real but **not uniform**:

| Query | found | Result |
|---|---|---|
| `Breaking Bad` | 102 | no exact S1E1 on page 1 |
| `Breaking Bad الموسم الأول` | 7 | all 7 are the right show |
| `Breaking Bad الموسم الأول الحلقة 1` | **1** | exact post `watch=2431225` |
| `باب الحارة` | 350 | season 13 only |
| `باب الحارة الموسم الأول الحلقة 1` | 2 | exact S1E1 `watch=2549755` |
| `الهيبة` | 61 | season 5 / رأس الجبل |
| `الهيبة الموسم الأول الحلقة 1` | 30 | **no exact match** — naming differs |
| `الهيبة الموسم الرابع` | 3 | **wrong season** (Typesense re-weights the token) |

So: Typesense treats the extra tokens as OR terms and re-ranks. It helps when the site's own
title contains those exact words, and hurts when it does not. **Correct rule: emit the qualified
query as an *additional* query, merge every query's results, dedupe once, then score. Never
replace the bare title.** The same pass also confirms: `ون بيس` does **not** find One Piece on
Cinemana (transliteration is unsafe); query the Latin title.

#### (d) Akwam — replace relevance search with the sitemap index (the biggest win) — VERIFIED

`/search?q=` is ordered **newest-first by post id, not relevance**:

- `باب الحارة` → `Akane-banashi` first; `باب-الحارة-الموسم-الثالث-عشر` only at rank 8.
- `Breaking Bad` → 23 items, none of them Breaking Bad.
- Only `section=` and `year=` narrow reliably: `q=interstellar&section=movie&year=2014` → exactly
  `movie/248/interstellar-2`.

The site ships a complete title index:

```
GET https://akwam.ss/sitemap.xml                 → 32 child sitemaps
GET https://akwam.ss/sitemap/series-0.xml        → 2 129 335 B, 5 722 <loc> + 5 722 <image:title>
GET https://akwam.ss/sitemap/movies-0.xml        → 3 350 647 B, 10 000 entries
GET https://akwam.ss/sitemap/movies-1.xml        →   436 510 B, 1 293 entries

<url><loc>https://akwam.ss/series/59/breaking-bad-الموسم-الاول</loc>
 … <image:title>Breaking Bad الموسم الاول</image:title></image:image></url>
```

Matching against this index is exact and complete: `Breaking Bad` → seasons 1–5,
`باب الحارة` → 13 rows (seasons 1–10, 12, 13 + ج11), `The Last of Us` →
`series/3911/the-last-of-us-الموسم-الاول`. Download once (~5.9 MB), cache, refresh daily —
no relevance guessing, no pagination, and the title carries the season ordinal.

#### (e) Wecima — the documented endpoint is gone — VERIFIED

`/ajax/search-api.php?q=` → **404**. The live site (`wecima.energy`) uses a nonce:

```html
var WecimaPro = {"ajax":"https://wecima.energy/wp-admin/admin-ajax.php","nonce":"64793ae399", …}
```
```
POST https://wecima.energy/wp-admin/admin-ajax.php
     action=wecima_live_search&nonce=<nonce>&q=<query>
→ {"success":true,"data":{"items":[{id,title,url,image,year,quality,type}, …]}}
```

Cap 8 items, **no pagination** (`/page/2` is 404), and it is AND-style: `الهيبة الموسم الرابع` →
**0**. Send the bare title only. The response now carries `year`, which the app can use for
matching. `wecima.sbs` and `wecima.cam/.live/.vip/.xyz` are dead/parked; the live host is
`wecima.energy`.

#### (f) Mycima — new domain, new form — VERIFIED

`window.MycimaLiveSearch` and `/Ajaxt/Searching.php` are gone. The live site
(`mycima.directory`) has a POST form to `/filtering/`:

```
POST https://mycima.directory/filtering/
     keywords=<query>        (GET on this path is Cloudflare-403; POST is 200)
```

24 results, relevant ordering: `باب الحارة` → 24, `Breaking Bad` → 24, `ون بيس` → 24
(the transliteration works here), `Oppenheimer` → 1. `page=2` returns the same 24 — the cap is 24.
Results are **per-episode** pages.

#### (g) Shahid4u and Lodynet — the search URLs are wrong — VERIFIED

- Shahid4u: `/search?s=` is **404**. `/?s=<q>` → 302 → `/search/<q>/`, with `/page/N` pagination.
  Live host: `shahid4u.top` (`shahied-4u.net` and `shahed4u.im` both 522). Results are
  per-episode posts, and the episode page renders the whole episode list (`ul.episodes-list`).
- Lodynet: `RequestSearch.php` is an **autocomplete**, not a search — `value=الهيبة` → `[]`,
  `value=Oppenheimer` → `[]`, and its single hit for `باب الحارة` is an unrelated dubbed series.
  Use `/?s=<q>` → `/search/<q>/` (with `/page/N`).

### 2.2 Corrected status table (VERIFIED 2026-12-10)

| Provider | Live domain(s) | Search | Shape | Stream |
|---|---|---|---|---|
| **Cinemana** | `cinamana.online` (+ `.cc`, `cinemana.cc`; `.vip` has a bad cert) | ✅ Typesense, 48/page, typo-tolerant | per-episode post + series index on every post | ✅ via `/cinema-stream?url=` proxy (proven) |
| **Akwam** | `akwam.ss` (`akwam.us` is an ad tracker) | ✅ but newest-first → **use sitemap** | season post `series/<id>/<slug>` | ✅ `/watch/<id>/…` → JSON-LD `contentUrl`, **https now works** (206, 902 MB) |
| **AlooyTV** | `bt.alooy-tv.xyz` | ✅ `/search?q=` (app uses `?s=` — ignored) | series page, episodes inline `?key=` | ⚠️ real MP4, **mislabeled `.jpg`**, needs Referer + no redirect |
| **Wecima** | **`wecima.energy`** | ✅ nonce `wecima_live_search`, cap 8 | per-episode | ❌ player host `akhbarworld.online` = 522 |
| **Mycima** | **`mycima.directory`** | ✅ `POST /filtering/`, cap 24 | per-episode | ❌ `govid.live/play/=…` JS shell |
| **FaselHD** | **`web121012x.faselhdx.life`** | ✅ `dtc_live` + homepage warm-up; **429 after ~8 rapid calls** | `/seasons/<slug>` → `/episodes/<slug>` (no `/series/` hop) | ⚠️ JW config obfuscated → webview (unchanged) |
| **Lodynet** | `lodynet.watch` | ⚠️ autocomplete only; `/?s=` is the real search | flat per-episode | ❌ `ServersWatch: []` now, populated by JS; Vinovo gone |
| **Shahid4u** | **`shahid4u.top`** | ✅ `/?s=` → `/search/<q>/` (+ `/page/N`) | per-episode + episode list on the page | ❌ `admin-ajax` behind a CF "Checking your browser" interstitial |

### 2.3 The four stream-layer findings

#### Cinemana — IP-bound CDN, fixed by the site's own proxy — VERIFIED

```
POST …/Server.php post_id=2431225
→ masterUrl = https://master.c.scdns.io/stream/v2/…/185.244.36.179/yes/…/www.faselhd.cc/master.m3u8
GET master           → 200 #EXTM3U, absolute variant
GET that variant     → 403 nginx        (URL IP is not this machine's egress IP)
server=0..5          → identical URL    (one server only; the parameter is ignored)
Referer/Origin/no headers → all 403
```

The site's own proxy rewrites the entire chain:

```
GET https://cinamana.online/cinema-stream?url=<encoded master>
→ 200 #EXTM3U, variant = https://cinamana.online/cinema-stream?url=…
GET that variant
→ 200, 799 #EXTINF segments (movie: 6228), each rewritten to …/cinema-stream?url=…
GET the first segment
→ 200  content-type: video/mp2t  1 567 544 B  magic 0x47 (MPEG-TS)
```

No headers required. **This is the fix for the best Arabic source**, and the report's note that
the proxy "does not rewrite relative URLs" is outdated — it rewrites absolute ones.

#### AlooyTV — not broken, *trapped* — VERIFIED (correction)

My first pass concluded "decoy image". The second pass checked the bytes:

```
GET <source>  with Referer: https://bt.alooy-tv.xyz/
→ 200  Content-Type: image/jpeg  Content-Length: 449 961 274  (Backblaze B2)
   bytes 0..15: 0000 0020 6674 7970 6973 6f6d   → "ftypisom" = MP4
   Range → 206

GET the same URL without Referer
→ 302 https://archive.org/download/aloo-ytv-fake-sites-direct-wide-phone/…mp4
```

So the stream is a **real MP4 with a lying extension and Content-Type**, guarded by a Referer
check and a decoy redirect. To play it: send the site Referer, **do not follow redirects**, and
override the media type (otherwise Chromium refuses an `image/jpeg` in `<video>`). The host is now
`vidN.zvde-dsn-01.xyz`, not the documented `vid8.2026-ss.xyz`.

#### FaselHD — warm-up fixes the 403, and there is a rate limit — VERIFIED

```
POST admin-ajax dtc_live  (cold, no cookies)        → 403 "Just a moment..."   (all 3 domains)
GET  https://web12318x.faselhdx.life/               → 301 → web121012x.faselhdx.life, 200
POST <final origin>/wp-admin/admin-ajax.php dtc_live → 200, real results
   trsearch=Oppenheimer → 1 ("فيلم Oppenheimer 2023 مترجم")
   trsearch=باب الحارة  → "<p>لا يوجد نتائج!</p>" (correctly empty)
```

Also: after ~8 rapid calls the endpoint returns **429** and recovers within seconds — the app must
throttle to ~1 req/s and retry 429. And `/seasons/<slug>` now links `/episodes/<slug>` directly;
the `/series/<name>-الموسم-الأول` hop is no longer needed.

#### Lodynet / Shahid4u / Wecima / Mycima — extraction paths changed

- **Lodynet**: `PostData.ServersWatch` is now `[]` in the HTML, populated later by
  `script_single.js` (`SwitchServer()` does `atob(Embed)`, special-cases ids 73 / 116413 with
  `TokenPlus1` / `TokenVidlo`). The old inline base64 path is gone, and Vinovo is absent from
  today's server list (vidlo, ok.ru, watchvideo, jawcloud, fembed, yourupload, uqload,
  dailymotion/playtube).
- **Shahid4u**: the server list is an empty `<ul class="servers-list">` and every `admin-ajax.php`
  POST returns a 745-byte Cloudflare "Checking your browser" page. The documented
  `const servers=[…]` + `/watch/resolve` flow no longer exists.
- **Wecima**: `data-watch="https://akhbarworld.online/?my_player=…"` → 522.
- **Mycima**: `data-watch="https://govid.live/play/=…"` → a JS sandbox that rewrites to
  `mycima.red`; the payload is not (reversed) base64 of a URL.

### 2.4 Matching and verification defects (independent of the sites)

| ID | Location | Defect | Proof |
|---|---|---|---|
| M1 | `arabicTitle.js:197` + `arabicMatch.js:75` | Year-only titles normalise to `""` and are hard-rejected | `normalizeArabicTitle("1917") === ""`; `scoreCandidate("1917","فيلم 1917",{type:"movie"})` → `rejected:"empty"`; same 2012/1984/2046 |
| M2 | `arabicTitle.js:377-406` | `parseEpisodeNumber` cannot read a bare number | `parseEpisodeNumber("8") === null` → episode-grid anchors are dropped |
| M3 | `arabicSources.js:120-121` | `verifyStream` scores any 3xx as dead | `if (status !== 403 && status !== 405 && status !== 501) return false` |
| M4 | `arabicSources.js:160-163` | The null-URL filter keeps `url: null` rows | `!c?.url` is true for `null` |
| M5 | `arabicSources.js:132-155`, `1398-1406` | The picker drops `season` and the provider `kind` | `toPickerList` emits only `"movie"|"tv"|null`; `resolveFaselhd:878` branches on `"seasons"` → `null` after a pick |
| M6 | `arabicSources.js:1234-1256` | The "3 alternates" retry can only try one | on retry `all === [next]`, `select()` rebuilds `ctx.alternates` from it → `[]` |
| M7 | `arabicSources.js:75-94` | `withBase` poisons a domain for 10 min on any throw, including one stale 404 | `_deadBase.set(…, DEAD_TTL)` wraps the whole resolver |
| M8 | `arabicTitle.js:105-161` | Prefixed noise survives | `normalizeArabicTitle("… لمسلسل Modern Love…")` → `"لمسلسل modern love hyderabad"` |
| M9 | `arabicSources.js:583` | AlooyTV search URL | `/?s=` vs the site's `/search?q=` |
| M10 | `arabicSources.js:969` | Lodynet hard-requires `vinovo\.` | Vinovo is absent today |
| M11 | `arabicSources.js:340-341` scope | `select()` for Cinemana passes no season/episode | it picks the best base match (S5E15 for an S1E1 request) and relies on the later index — fine only if the index read succeeds |

### 2.5 Domain rotation — the automatic fix (VERIFIED)

This is the cross-cutting maintenance problem: the working host changes, and it changes **while
the app is running** (the site issues a 301 to a new `webNNNNNx` host from one load to the next).
The app's `DOMAINS` lists are static, and `withBase` keeps using the *original* base for every
request after the first — so a rotated host yields a 403 and a silent failover.

Verified chains today:

| Seed | Result |
|---|---|
| `https://faselhd.pro/` | **3 hops → `https://web121012x.faselhdx.life/` (200)** |
| `https://web12318x.faselhdx.life/` | 301 → `web121012x.faselhdx.life` |
| `https://faselhd.cc/` | **403, no redirect** — not a usable seed |
| `https://wecima.digital/` | → `https://wecima.energy/` (200) |
| `https://mycima.house/` | → `https://mycima.fly/` (403 Cloudflare, but the redirect names the new host) |
| `https://shahied-4u.net/` | 2 hops → `https://shhed4u.net/` — **522** (origin down) |
| `https://shahid4u.top/` | **200, `شاهد فور يو`, `?s=Tulsa King` → `/search/Tulsa+King` with real results** |

`shhed4u.net` is the canonical redirect target, but its origin is down from this machine while
`shahid4u.top` serves the same catalogue (Tulsa King verified) — keep `shahid4u.top` as the working
host and `shhed4u.net` as a seed.

**Correct technique (fully automatic, no manual updates while any seed lives):**

1. Keep a small list of **stable seeds** per provider (the ones that only redirect, e.g.
   `faselhd.pro`, `wecima.digital`, `mycima.house`), never the versioned host as the fixed base.
2. On resolve, `GET` the seed with redirects followed, then **adopt `res.url`'s origin** as the
   base for every later request in that run.
3. Persist the last-known-good origin per provider, with a short TTL; re-probe the seeds when it
   starts failing.
4. Never treat a `403` from a bare POST as "domain dead" — warm the session with a homepage GET
   first (FaselHD), and only poison a host on DNS/TLS/5xx from the *search entry* request.
5. Health-check the stored origin at startup (one HEAD/GET); if it fails, re-run step 2.

**What cannot be automated:** when every seed is dead at once (Shahid4u's `shahied-4u.net` →
`shhed4u.net` 522, Wecima's old aliases parked). There is no official "domains" page for these
sites (unlike `vidsrc.domains` for the global tier), so search-engine discovery is the only
option and it is brittle. A rare manual seed update is unavoidable; everything else can be
automatic.

**Code location:** `withBase` (`arabicSources.js:75-94`) must return the redirected origin, not
just the result; `DOMAINS` should hold seeds, not the resolved hosts.

### 2.6 What changed since the 2026-12-03 report

| Item | Dec 3 | Today |
|---|---|---|
| Akwam mirror | `akwam.us` usable | `akwam.us` → ad tracker; only `akwam.ss` |
| Akwam search | implied usable | newest-first; **sitemap index is the correct mechanism** |
| Akwam stream | `https://` fails TLS | `https://` works (206) |
| AlooyTV search | `GET /search?q=` | same; **the app's `?s=` is ignored** |
| AlooyTV CDN | `.mp4` on `vid8.2026-ss.xyz` | `.jpg` on `vidN.zvde-dsn-01.xyz`, **MP4 bytes**, `image/jpeg` |
| Wecima | `wecima.sbs`, `/ajax/search-api.php` | **dead** → `wecima.energy` + nonce ajax (404 on the old path) |
| Wecima stream | `mycima-my.com/?edn_player=` | `akhbarworld.online/?my_player=` (522) |
| Mycima | `.house/.living/.tours`, `MycimaLiveSearch` | **`mycima.directory`**, `POST /filtering/` |
| Mycima coverage | "0 results for باب الحارة" | **24 results** |
| Mycima stream | `ednlink.cddn.space` | `govid.live/play/=…` obfuscated |
| FaselHD | `web12318x`; `/seasons→/series→episodes` | **`web121012x`**; `/seasons→/episodes`; **429 rate limit** |
| Lodynet servers | inline base64 `ServersWatch` | `ServersWatch: []`, populated by JS; Vinovo gone |
| Shahid4u | `shahied-4u.net`, `/search?s=` | **`shahid4u.top`**, `/search?s=` 404, `/?s=` → `/search/<q>/`, admin-ajax CF-gated |
| TMDB/IMDb ids | none | still none anywhere (Shahid4u's "TMDB"-named posts carry no id) |

The reports' site-shape knowledge is largely right; the **endpoint and domain layer** has rotted
in five places, and the implementation had already drifted from the reports in three more
(`/?s=` vs `/search?q=`, Lodynet's JSON endpoint, FaselHD's bare POST).

---

## 3. Global (embed) tier

### 3.1 Method caveat

These providers load in a **real Chromium webview**. A curl 403 caused by a missing browser
header or a Cloudflare bot check is not a failure in the app. Example: `embed.vidrift.net`
returns 403 to a plain client and **200 once `sec-ch-ua` / `Sec-Fetch-*` are sent**. Verdicts
below separate "domain/origin dead" (real) from "header-gated" (not real).

### 3.2 Current 12 — live status

| Source | Status | Evidence |
|---|---|---|
| BingeAPI | ✅ **strongest** | 200, `Fight Club (1999) · BingeAPI`; `/api/servers` → **13 servers** with capability notes; HLS+DASH+MP4 |
| VidSrc (`vidsrc.sh`) | ✅ | `vs_src.php` → `stellarconductornexus.com/embed/movie/550?vs=…` → `window.CFG`; single-use tokens; **`vsembed.ru` is a byte-identical mirror** |
| VidSrc.pk | ✅ | 200; `/api/providers` → 3 healthy (auto/netmirror/vidlink); injects ad hosts |
| VidLink | ✅ | 200, JWPlayer; anime route `/anime/{malId}/{n}/{sub|dub}` (verified 200) |
| VixSrc | ✅ | `/api/movie/550` → `src`; only 2 servers; `.to` is the only live host |
| Vidfast | ✅ | 200, SSR "You're Watching"; backend network `filmpire.sc` etc. |
| Aether | ⚠️ degraded | SPA shell only, `x-frame-options: DENY` (app strips it), CF-gated backend, Turnstile support |
| Vidrift | ✅ **in a real frame only** | 403 to scripts **by design**; docs: “a `sandbox` attribute … breaks it” |
| VidNest | ✅ | 200 shell; anime route verified 200; re-hosts VidRift streams |
| DeVideoSrc | ✅ | `POST /api/resolve` → dropload/supervideo/doodstream/mixdrop; **7 providers** |
| Frembed | ✅ | 200 French player; JSON API 403 without a browser session |
| KinoHub | ❌ **replace** | 774-byte `Kinobox.in` SPA shell, no server-rendered player; Kinopoisk id, RU/UA only |

### 3.3 Two configuration bugs found in the app (higher impact than any new provider)

**G1. The default source is configured in the exact way its provider says breaks it.**

`playerSources.mjs:553` → `NON_ANIME_DEFAULT_SOURCE = "vidrift"`.
`playerSources.mjs:96` and `:145` set `noSandbox: true` for BingeAPI and VidSrc.pk only.
Vidrift has no such flag, so `TVPage.jsx:2618` / `MoviePage.jsx:1484` apply
`sandbox="allow-scripts allow-same-origin allow-forms"`.

Vidrift's own documentation (fetched today):
> “What breaks it? A `sandbox` attribute on the iframe, and fetching an embed URL with a script
> instead of framing it.”

So the app starts every non-anime title on a source it has itself sandboxed. Fix: add
`noSandbox: true` to Vidrift (or remove the sandbox attribute entirely — it provides no security
benefit with `allow-scripts allow-same-origin`, and the main process already strips every
dangerous preference in `webviewGuard.js`).

**G2. BingeAPI gained a 13th server.** Live `/api/servers` returns 13, including **Regulus 95**
(HLS, 4K, multi-audio). `sourceServers.mjs` lists 12 and omits it. Also `note: "12 servers"` is
stale.

**G3. Anime routes are unused.** The app gives an anime route only to VidNest (`animeUrl`) and
HiAnime. Verified live today: `vidsrc.sh/embed/anime/21/1` → 200, `vidlink.pro/anime/21/1/sub` →
200, `vidnest.fun/anime/21/1/sub` → 200, and VidRift documents
`/embed/anilist/{id}/{episode}`. `playerSources.mjs:235` even says VidRift has anime “but not with
anilistId” — that comment is wrong.

### 3.4 Providers worth adding (live-verified)

| Candidate | URLs | Evidence | Verdict |
|---|---|---|---|
| **NontonGo** | `nontongo.win/embed/movie/{tmdb\|imdb}`; `/embed/tv/{id}/{s}/{e}`; anime `/anime/{anilist}/{ep}/play` and `/anime/stream?id={mal}&e=&type=MAL_ID` | 200, server-rendered JSON `cfg` with 3 servers (MIX/HD/VIP); correct titles on TMDB, IMDb, AniList and MAL; no captcha | **Add first** — covers 4 id families, closes the anime gap |
| **2Embed / vidsrc.buzz** | `2embed.cc/embed/{id}`, `2embed.cc/embedtv/{id}&s=&e=`; direct `vidsrc.buzz/embed/…` (needs Referer) | 200; `var Q = {… "servers":[VRS2, VRH1, XPT1, XPT2]}`; TMDB+IMDb; 4 servers | **Add** — second independent multi-server stack |
| **AutoEmbed** | `autoembed.me/movie/tmdb/{id}`, `/tv/tmdb/{id}-{s}-{e}` → `player.autoembed.me/embed/…` | 200; `player.autoembed.me` 74 KB; shares the `stellarconductornexus.com` upstream with VidSrc | Consider — redundancy, not diversity |
| **EmbedWave** | `embedwave.cc/embed/movie/{id}`, `/tv/{id}/{s}/{e}?server=nxsha|cinesrc|videasy` | 200; iframe `web.nxsha.app`; 3 backends, `cinesrc.st` verified | Consider — 2 live backends, 1 dead (videasy DNS) |
| **MultiEmbed** | `multiembed.mov/?video_id={id}&tmdb=1[&s&e]` | 200 → `streamingnow.mov`, 678 KB player | Hold — Cloudflare Turnstile gate |
| **EmbedMaster** | `embedmaster.link/movie/{id}`, `/tv/{id}/{s}/{e}` | 200 → `embdmstrplayer.com/v2/…`, correct titles | Hold — Turnstile captcha before playback |
| **vsembed.ru** | same shape as `vidsrc.sh` | byte-identical 81 220 B, same `/vs_src.php` | **Add as a free failover host** |

Dead/parked today (so the candidate list can be pruned): `vidsrc.xyz`, `.in`, `.pro`, `.icu`,
`.vip`, `.biz`, `.net` (parked), `.nl` (parked), `.cc` (522), `.io` (522), `embed.su` (parked),
`embedsu.com`, `2embed.org` (parked), `2embed.xyz` (for sale), `2embed.skin`, `2embed.to`,
`moviesapi.club`, `moviesapi.to`, `moviesapi.vip`, `hexa.watch`, `superembed.stream`,
`vidcore.org`, `vidsrc.wtf`, `vidsrcme.ru`, `vidbinge.com`, `111movies.com`, `vidora.su`,
`vidplay.*`, `doflix.*`, `smashy.stream`, `pstream.mov`, `gdriveplayer`.

### 3.5 Reality check on "stronger servers"

The current 12 already cover nearly every live free backend. Most circulating "new" names are
**aliases of the same two or three engines** (`vidsrc.sh` → vsembed.ru/vidsrc.me/vidsrc.to;
VidPrime → vidsrc.pm/vidflix.club; VidFast/VidNest share a backend family; AutoEmbed/VidSrc share
`stellarconductornexus.com`). Adding those increases the picker but not reliability. The real
gains are: **NontonGo** (new catalogue + 4 id families), **2Embed/vidsrc.buzz** (new engine), and
**using the anime routes already available**.

### 3.6 Anime tier — verified end-to-end

```
GET hianime.fm/search?keyword=One Piece      → 200, numeric id 1
GET /api/theme/episode/list/1                → 200, JSON {status,totalItems,html}, 1.16 MB
GET /api/theme/episode/servers?episodeId=1   → 200, 6 blocks (sub/dub × ZokoAnime/HD-1/ZokoStream)
    data-hash = base64("https://zokoanime.video/stream/mal/21/1/sub")
GET embed                                    → 200, window.__P present
base64 → XOR "otaku-embed-v1" → JSON         → {src:"https://hls.dramahot.top/p/…/master.m3u8?v=…"}
GET master                                   → 200, #EXTM3U
```

The described technique is correct and current. Drift: embed host `zokoanime.video`, CDN
`hls.dramahot.top`; the config now also carries `backup_src`, `sprite_vtt`, `chapters`,
`default_audio`, `skip`.

---

## 4. Recommendations, ranked

### Arabic (impact order)

1. **Cinemana: play through `/cinema-stream?url=`.** One wrapper in `resolveCinemana`; proven
   segment-level. Restores the best source.
2. **Build a domain resolver (seeds → redirect → adopt origin).** Cross-cutting and fully
   automatic: `faselhd.pro` → `web121012x.faselhdx.life` (3 hops, verified), `wecima.digital` →
   `wecima.energy`, `mycima.house` → `mycima.fly`. Persist the last good origin, health-check it,
   re-probe seeds on failure. Only the seed list ever needs a manual touch (§2.5).
3. **Akwam: switch to the sitemap index.** Removes the relevance problem entirely; cache daily.
4. **Search loop:** merge all queries (bare title, original title, optional year, optional
   qualified `الموسم/الحلقة`), dedupe once, score; paginate Cinemana (48/page) and Shahid4u
   (8/page). Do not stop at the first query with hits.
5. **Fix the five endpoints/domains** (table in §2.2): AlooyTV `/search?q=`; Wecima `wecima.energy`
   + nonce ajax; Mycima `mycima.directory` + `POST /filtering/`; FaselHD `web121012x` + warm-up +
   throttle; Shahid4u `shahid4u.top` + `/?s=`.
6. **AlooyTV media:** keep the Referer, never follow redirects, force `Content-Type: video/mp4`.
7. **Lodynet:** replace the autocomplete with `/?s=` → `/search/<q>/`; add a current extractor or
   disable (Vinovo is gone).
8. **Stop silent failover** on resolver errors, and stop poisoning a domain for 10 minutes on one
   stale post (M7).
9. **Matcher fixes:** M1 (year-only titles), M2 (bare numbers), M3 (3xx), M5 (picker fields),
   M6 (retry alternates).

### Global

9. **Add `noSandbox: true` to Vidrift** (or drop the sandbox attribute). This is the app's
   default source and its docs say the sandbox breaks it.
10. **Add Regulus 95** to `sourceServers.mjs`, fix the "12 servers" note.
11. **Use the anime routes**: VidSrc `/embed/anime/{anilist}/{ep}`, VidLink
    `/anime/{malId}/{n}/{sub|dub}`, VidRift `/embed/anilist/{id}/{ep}`.
12. **Add NontonGo** and **2Embed/vidsrc.buzz**; add `vsembed.ru` as a VidSrc failover host;
    consider AutoEmbed and EmbedWave. Replace or drop KinoHub (shell only).
13. **Health-check before playback:** these domains rotate monthly. A source that fails N times
    should be marked unavailable instead of silently swapped.

### Test gaps

14. No test exercises `searchAll`, `withBase`, `select`, `pickNextAlternate`, `matchesEpisode`,
    `verifyStream`, or any resolver end-to-end. The shipped defects (first-query-wins, domain
    poisoning, 3xx-as-dead, picker field loss) are exactly the ones those tests would catch.
    Add fixture tests from the raw responses saved in `/tmp/opencode/research-arabic/`.

---

## 5. Appendix — evidence

Harness: `/tmp/opencode/audit/{probe.cjs,cinemana.cjs,e2e.cjs,candidates.cjs}` (read-only require of
the repo modules). Raw provider bodies: `/tmp/opencode/research-arabic/<provider>/`.
Global sweep: `/tmp/opencode/research-global/REPORT.md`.

App's own resolver, 13 cases (2026-12-10):

```
cinemana | movie Oppenheimer 2023   FAIL No playable stream found   (CDN 403; proxy fixes it)
cinemana | tv Breaking Bad s1e1     FAIL No playable stream found   (CDN 403; proxy fixes it)
cinemana | tv Breaking Bad s5e8     FAIL No playable stream found
akwam    | movie Oppenheimer 2023   OK   mp4 s301d4.dl365s.com/…/Oppenheimer.2023.1080p…
akwam    | tv Breaking Bad s1e1     FAIL (title not on site)
alooytv  | tv باب الحارة s1e1       FAIL no-match (wrong search URL)
alooytv  | movie Oppenheimer 2023   FAIL no-match (0 results; not in catalogue)
lodynet  | tv باب الحارة s1e1       FAIL no-match
lodynet  | movie Oppenheimer 2023   FAIL no-match
wecima   | movie Oppenheimer 2023   FAIL HTTP 522
mycima   | movie Oppenheimer 2023   FAIL search endpoint not found
faselhd  | movie Oppenheimer 2023   FAIL search HTTP 403 (warm-up fixes it)
shahid4u | movie Oppenheimer 2023   FAIL too many redirects
```

Repo state after the audit: `git status --porcelain` → empty.

## 6. Download path (2026-12-18)

The external downloader was replaced by an engine in the main process
(`src/ipc/downloader.js`). The earlier evidence behind this: a portable
`vid-dl-cli` build downloaded an HLS playlist whose proxy answered 238 of 408
fragments with a 1×1 WebP image; the binary wrote those bodies into the output
as if they were video, never remuxed the transport stream, and left a file
named `.mp4` that started with image bytes. VLC therefore discarded its TS
demuxer and fell back to the MPEG-PS demuxer.

The engine refuses a body whose content type is an image, HTML, JSON or plain
text, refuses an empty segment, checks the length of a byte-range answer,
sniffs the container before naming the file, and fails when the result is not
a video container. A live run on Apple's fMP4 example (separate audio
rendition) produced a 1920×1080 H.264 + AC-3 MP4 that decodes cleanly.

## 7. Arabic tier re-audit (2026-12-18)

Every provider was probed from this machine with the app's own HTTP client.

| Provider | What was wrong | What the app does now |
|---|---|---|
| Mycima | The watch page answered `403 cf-mitigated` to a request without a `Referer`, and to a foreign one; the stream was behind a JavaScript shell | Every page request carries `Referer: <base>/`; the `data-watch` servers resolve through the `edn_player` page, the govid iframe (`const Mohix`, hex playlist that only answers to the embed's `Referer`), the uqload embed rewrite or a packed `links` block |
| Wecima | The nonce live search is AND-style and capped at 8; `<btn data-url>` servers no longer exist | The WP REST search runs beside the live search; seasons come from `data-season` and the theme's `Single/Episodes.php`; servers come from `data-watch` |
| AlooyTV | The seed `bt.alooy-tv.xyz` only redirects to a landing page, so every search returned nothing | Seeds are the live `alooytvNN.xyz` hosts, and the landing page is asked for the current one when no seed answers |
| Akwam | Every resolve downloaded a ~6 MB sitemap index (19–28 s, sometimes a timeout) | Its own `/search?q=` runs first; the sitemap is the fallback and stays cached for a day |
| Shahid4u | `/?s=` answered with the homepage, so no search ever returned a hit; `shahid4u.top` answers 200 but is a stale mirror | `/search?s=` with `show-card` results, the `epss` episode list, `POST /watch/resolve` with the CSRF token and session cookies, then the fastvid or uqload embed; the result carries the watch page as `Referer` |

Not reachable from a plain HTTP client at all: `wecima.tips` (the `/watch/<slug>`
host) answers a Cloudflare managed challenge on every path, including
`/wp-json/`. The app keeps the host that answers, `wecima.energy`.
