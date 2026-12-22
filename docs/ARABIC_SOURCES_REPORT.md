# Streambert — Arabic + General Source Tier: Implementation Report

> **Superseded in part (2026-12-10).** The endpoint and domain layer below was
> verified on 2026-12-03 and has since drifted: five providers moved domain or
> changed their search API, Akwam's relevance search was replaced by its sitemap
> index, and Cinemana's stream now plays through the site's own proxy. The
> current mechanisms are in `docs/SOURCES_REPORT.md`; the evidence for the drift
> is in `docs/SOURCES_AUDIT_REPORT.md`. The site-shape knowledge here is still
> accurate for the parsers.

> **Superseded in part again (2026-12-12).** Two shapes below have drifted and
> are corrected in `docs/SOURCES_REPORT.md` §3.2/§3.3: FaselHD now serves
> content under category-prefixed paths (`/asian-series/`, `/asian-episodes/`)
> next to the plain ones, and its season ordinal must be read from the slug
> rather than the title block; Akwam links most episodes as `/episode/<id>`
> without a slug. The app also searches a title's TMDB Arabic alternative
> names in a second pass, because these sites index a show under its local
> name.

> **Superseded in part again (2026-12-18).** Six shapes below have changed and
> are described in `docs/SOURCES_REPORT.md` §3.2/§3.3: Mycima answers 403 to a
> page request without its own `Referer` and serves its streams through a govid
> iframe chain; Wecima searches through its WP REST index beside the nonce live
> search and lists seasons with `data-season` + `Single/Episodes.php`; AlooyTV
> moved to `n.alooytv19.xyz` (the old host is a landing page); Akwam's own
> `/search?q=` is tried before its sitemap index; Shahid4u is a Laravel site that
> searches at `/search?s=` and resolves servers through `POST /watch/resolve`
> into a fastvid or uqload embed. A host that carries a version is discovered
> from the provider's landing page instead of being guessed.

Date: 2026-12-03. Everything marked **VERIFIED** was checked live from this machine
(curl / real Chromium) in this session — either by me or by the research passes, both noted.
No application code was changed for this report. YouTube is deliberately excluded.

Companion files: `/tmp/opencode/streambert-arabic-sources-report.md` (earlier draft, superseded),
`/tmp/opencode/streambert-streaming-sources-report.md` (foreign providers, already implemented in PR #2).

---

## 0. Decisions locked in

1. **No YouTube** — no fallback, no source entry.
2. **No separate "Arabic" section in the app.** The user searches TMDB exactly as today, presses
   Play, and the app resolves a stream by *title* against the Arabic providers. Arabic providers
   are ordinary servers in the same picker.
3. **Arabic providers are not Arabic-only.** They carry foreign films and series with burned-in
   Arabic subtitles (`مترجم`) or Arabic dubs (`مدبلج`), so they must be offered for any title,
   not gated on `original_language === "ar"`.
4. **Server picker grouped**: Arabic / Anime / Foreign, with headers.
5. **Automatic failover** when a source has no stream, so the user does not try servers by hand.
6. **Correctness first**: the right title, the right season, the right episode — with a
   disambiguation picker when matching is ambiguous instead of guessing.

---

## 1. Verified sources

### 1.1 Cinemana online — `cinamana.online` (aliases `cinamana.cc`, `cinemana.cc`, `cinemana.vip`)

The "online" (all-countries) Shabakaty front-end. WordPress, no login, no Cloudflare challenge,
no rate limiting observed. **Best structured source in this report.**

**Search — use this, not WP REST** (VERIFIED by research pass; I verified the WP REST variant):
```
POST https://cinamana.online/wp-admin/admin-ajax.php
Content-Type: application/x-www-form-urlencoded
action=typesense_search&q=<query>&page=<n>
```
JSON body, no auth/cookie/referer/UA needed, typo-tolerant, 48 hits per page (`per_page` is
ignored server-side). Document fields: `id`, `title`, `url`, `image`, `created_at`
(`created_at` is the **upload** date, not the release year).
`found`/`out_of` are totals (index ≈ 210 108 posts).
Fallback HTML search: `GET /?s=<query>` (cards are `watch=<id>` links).
WP REST works but is noisy (searches post content): `GET /wp-json/wp/v2/posts?search=<q>&per_page=100`.

**Categories** (`/wp-json/wp/v2/categories?per_page=100`, all top level) — useful for
disambiguation and for the Anime group:

| id | count | name |
|---|---|---|
| 165315 | 32 390 | مسلسلات عربية (Arabic series) |
| 180814 | 2 656 | عربية |
| 155584 | 146 667 | مسلسلات أجنبي (foreign series) |
| 155719 | 16 277 | أفلام أجنبي (foreign movies) |
| 133525 | 4 340 | مسلسلات تركية |
| 155774 | 911 | أفلام هندي |
| 168308 | 321 | مسلسلات آسيوية |
| 168305 | 149 | أنمي (anime) |
| 168306 | 107 | برامج |

**Stream resolver** (VERIFIED by me end-to-end):
```
POST https://cinamana.online/wp-content/themes/EEE/Inc/Ajax/Single/Server.php
post_id=<id>            # also works as GET ?post_id=… ; no Referer/UA/cookie needed
```
Returns **player HTML**, not JSON, in several shapes. Parse in this order:

1. `const masterUrl = "<url>"` → direct stream (most common).
2. `<video id="v">` + `const u='<url>.m3u8'` → HLS.
3. `<iframe src="https://cinamana.online/acm.php?url=<encoded embed>">` → fetch `acm.php?url=…`
   (no referer needed) and extract `file:"…"` from the returned embed HTML.
4. `<iframe src="https://arabhd.onl/embed-….html">` or `mp4plus.org/embed-….html` → embed host.
5. `<iframe src="https://geo.dailymotion.com/player/xdat4.html?video=…">` → Dailymotion.
6. Legacy PHP dump: `Array ( [success] => 1 [qualities] => Array(…[label],[id]) [sources] => Array(…[file],[type],[label]) )`
   → use `sources[].file`.
7. Plain-text `RE_RENDER_NOW` (13 bytes) → **no stream**; treat as failure and fail over.
   Roughly 8 of 37 newest posts returned this; retried 4× with 8 s gaps, consistently.

Extra JSON mode exists but returned `{"ok":false,"qualities":[]}` in every test today:
`post_id=…&force_refresh=1&myseed_refresh_json=1`.

**Series structure** (VERIFIED): there is no series post. Every episode is its own post and
**every episode page renders the whole series index**:
```html
<button data-target="season-176056" class="season-trigger">موسم 1</button>
<div id="season-176056" class="season-wrapper">
  <a href="https://cinamana.online/watch=2227546/"><span>EP</span><span>8</span></a>
```
Season ids are WordPress term ids — map TMDB `season_number` by reading the **button label**
(`موسم N`), never by arithmetic. Episode numbers restart at 1 per season. Long seasons paginate:
```
POST /wp-admin/admin-ajax.php
action=load_more_episodes&season_id=<term>&page=<n>&current_post_id=<post_id>
```

**Stream CDNs and their constraints** (VERIFIED):

| Host | Type | Headers | Token | TLS |
|---|---|---|---|---|
| `fvideo6d.ddns.me` (Nimble) | HLS | none | none; `nimblesessionid` is a long-lived session handle and **must be kept on every segment request** | valid |
| `s302d2.downet.net`, `s204d1.dl365s.com` | MP4 | none | **timestamp in path, ~24 h** | `downet.net` **invalid**; `dl365s.com` chain incomplete |
| `aflm-s7-qzy.cdnz.quest` (via `acm.php` / mp4plus) | MP4 | none | none | valid |
| `master.c.scdns.io`, `r467--*.c.scdns.io` (fasel-hd origin) | HLS | none | **per-request token + timestamp + geo code** | valid |

Also: `downet.net` / `dl365s.com` responses carry `Content-Disposition: attachment`,
`Content-Type: application/octet-stream`, `Accept-Ranges: bytes`, `Access-Control-Allow-Origin: *`.

**Other facts**: no IMDb/TMDB id anywhere on the site; movie titles embed the year
(`فيلم Oppenheimer 2023 مترجم`), series titles embed season/episode
(`مسلسل The Institute الموسم الثاني – الحلقة 4`); `class_list` leaks `genre-<id>`,
`country-<slug>`, `series-<slug>` but those taxonomies are not queryable; **no subtitle tracks
at all** (Arabic is burned in or the item is dubbed); `/cinema-stream?url=` is an HLS proxy that
does **not** rewrite relative URLs (only useful for masters with absolute variants);
`cinemana.shabakaty.cc` and `cee.buzz` are TCP-unreachable from here, and the Android APK is
just a WebView wrapper around this web version — the old `api/android/...` API is gone.

### 1.2 Akwam — `akwam.ss` (mirror `akwam.us`)

**VERIFIED by me end-to-end**, including Bab Al-Hara.
```
GET  https://akwam.ss/search?q=<urlencoded>        # absolute result URLs, &page=2 pagination
GET  https://akwam.ss/series/<id>/<slug>           # 30 episodes, slug has الموسم-<ordinal>
GET  https://akwam.ss/episode/<epId>/<seriesSlug>/الحلقة-<N>
GET  https://akwam.ss/watch/<fileId>/<epId>/<seriesSlug>/<epSlug>
     → JSON-LD "contentUrl": https://s301d1.downet.net/download/<token>/<hash>/<name>.mp4
```
Stream: **200/206 on `http://`, `Accept-Ranges`, 417 MB, CORS `*`, `Content-Disposition: attachment`,
no Referer/UA needed; `https://` fails TLS**; token ≈ 24 h; CDN host prefix varies.
Movies live at `/movie/<id>/<slug>` and expose several qualities.
Season is an Arabic ordinal in the slug (`الموسم-التاسع` = 9) — needs an ordinal table.

### 1.3 Mycima — `mycima.house` (mirror `mycima.living`)

**VERIFIED by me end-to-end.**
```
GET  https://mycima.house/          → window.MycimaLiveSearch = {"endpoint": ".../Ajaxt/Searching.php", ...}
POST <endpoint>  (Referer: https://mycima.house/, form-encoded)  search=<arabic title>
     → HTML fragment of result links, or mycima-live-search-empty
GET  <watch page>  → data-watch="https://mycima-my.com/?edn_player=…"
GET  <player page> (Referer: watch page) → const videoUrl = "https:\/\/ednlink.cddn.space\/watch\/<slug>.mp4"
```
Only `?edn_player=` works (`?my_player=` returns the homepage). Stream: 200, `video/mp4`,
927 MB film, 206 on Range, no headers, no attachment disposition. Quality buttons are dead code;
some titles are HLS. **No series landing page** — search returns per-episode pages with
`-حلقة-N` slugs, and searching `الهيبة حلقة 1` does **not** filter by episode, so parse the slug.
0 results for `باب الحارة`, `الأسطورة`, `طاش ما طاش`.

### 1.4 AlooyTV — `bt.alooy-tv.xyz`  ← cheapest to implement

**VERIFIED by research pass.**
```
GET https://bt.alooy-tv.xyz/search?q=<query>       # HTML; autocomplete JSON at /home/autocompleteajax
GET https://bt.alooy-tv.xyz/watch/<12-char-id>.html[?key=<epkey>]
    → <video><source src="https://vid8.2026-ss.xyz/<Show>/<NN>.mp4" type="video/mp4">
```
Seasons are blocks in the page (`الموسم الثالث` + `Ep#1` links); `?key=` selects the episode and the
MP4 host varies per episode. **The MP4 requires `Referer: https://bt.alooy-tv.xyz/`** — without it
the server 302s to an `archive.org` **decoy video**, so a player that follows redirects silently
plays the wrong file. No UA needed. No subtitle tracks.

### 1.5 Wecima — `wecima.sbs`

**VERIFIED by research pass.**
```
GET https://wecima.sbs/ajax/search-api.php?q=<query>   # JSON array, no headers at all
    → [{"url":"…/movie/<b64id>/<ar-slug>","text":"…","poster":"…","type":"thumbnail"}]
GET <movie page>  → <btn data-xpage="16334" data-url="<base64>">UpDown</btn>
```
Two traps: **`data-url` is base64 with the leading `aHR0c` (`http`) stripped** — prepend it before
decoding; and **the visible labels are shuffled** (`UpDown` is really `okstream.online`,
`Filelions` is a Byse host, `Mixdrop` is empty). Seasons are separate URLs
(`/serie/<b64id>/<slug>` → `الموسم 1` links); episodes at
`/watch/<b64id>/episode/<id>/<slug>` with `الحلقة N` titles.
The `okstream.online` server unpacks (Dean-Edwards) to a JW config with
`https://rapos-vad2dash-bafds.cloudcdn.casa/hls2/…/master.m3u8?t=…&s=…&e=86400&v=…&srv=…&i=…&sp=0`
— **200 with bare curl, but the query string must be preserved on every segment** (dropping it
returns 403), and `okstream.online` **forbids any Referer** (returns
`Video embed restricted for this domain`), which is why Wecima wraps it in a blob URL.

### 1.6 FaselHD — `web12318x.faselhdx.life`

**VERIFIED by research pass.** All of `faselhd.pro/.club/.cc` and `fasel-hd.co` 301 here.
```
POST https://web12318x.faselhdx.life/wp-admin/admin-ajax.php   action=dtc_live&trsearch=<query>
     → HTML fragment, <div class="postDiv"><a href="…/movies/<ar-slug>">
GET  …/movies/<ar-slug> | …/episodes/<ar-slug>
     → <li onclick="player_iframe.location.href='…/video_player?player_token=…'">
GET  …/video_player?player_token=…
     → JW Player 8.33.2 config wrapped in javascript-obfuscator
```
The m3u8 is **not** in the HTML and no m3u8 request is made (`preload:"none"`), so request
interception alone does not work. The working route is to load `video_player?player_token=…` in
the existing `<webview>` and read the config by hooking `jwplayer().setup()` /
`jwplayer().getPlaylistItem().file`. Decoded config:
```json
{"sources":[{"type":"hls","file":"https://master.c.scdns.io/stream/v2/<token>/<ts>/normal/0/<client-ip>/yes/<hash>/<host>/master.m3u8"}],
 "qualityLabels":{"289":"360p","1284":"720p","2517":"1080p"}}
```
**The URL is IP-bound and time-bound**: substituting a different IP returns nginx 403, and the
token rotates per request. Series: `/seasons/<series-slug>` → `seasonDiv` links to
`/series/<name>-الموسم-الأول` → `<div class="epAll">` with `/episodes/<slug>-الحلقة-N` anchors.
No subtitle tracks.

### 1.7 Lodynet — `lodynet.watch`  (`lodynet.co` is dead and redirects to an ad tracker)

**VERIFIED by research pass.**
```
GET https://lodynet.watch/?s=<query>          # HTML
GET <arabic-slug>/                            # watch page
    → const PostData = { ServersWatch: [{Name, Embed:"<base64>", Id, Encrypted:false}, …] }
```
Embeds are plain base64 (no prefix trick). Servers: `vidlo.us`, `megamax.me`, **`vinovo.to`**,
`voe.sx`, `ok.ru`, `dsvplay.com`, `mixdrop.top`, `hgcloud.to`, `uqload.vc`. The Vinovo server is
proven end-to-end. Series are flat Arabic-slug posts; season/episode exist only in the slug/title.

### 1.8 Shahid4u — `shahied-4u.net`  (`shahed4u.im` 301s here)

**VERIFIED by research pass.** 403 to a no-UA curl (Cloudflare **WAF block page**, not a
challenge) and **200 with a browser User-Agent**.
```
GET  https://shahied-4u.net/search?s=<query>     # ?search= returns an empty page
GET  /film/<slug>  → <a href="/watch/<slug>" class="btn watch">
GET  /watch/<slug> → page exposes:
      const servers = [{id, name, rank, resolve_token}, …]
      const watchResolveKey = "…"; const resolveUrl = "/watch/resolve"; const csrfToken = "…"
POST /watch/resolve   (Accept: application/json, Content-Type: application/json,
                       X-CSRF-TOKEN, X-Requested-With: XMLHttpRequest, X-FP-Event-ID,
                       session cookie from the watch page)
      body {key: watchResolveKey, token: <server.resolve_token>, human_signal: null}
      → {"ok":true,"url":"/m/<hash>"}
GET  /m/<hash>  → wrapper with <iframe src="https://vinovo.to/e/<code>">
```
Anti-scraping details that matter: there is a **honeypot** button
(`data-honeytoken="watch"`, `tabindex="-1"`, `display:none`) — **never use a `data-honeytoken`
token**; a human-signal script counts trusted pointer/key events into `sessionStorage`
(`human_signal:null` is accepted); resolve tokens are reusable; one of nine servers returned
`انتهت جلسة المشاهدة` (rate limiting). Servers resolve to 8 hosts; only **Vinovo** is proven.

### 1.9 Vinovo — shared extractor used by Shahid4u and Lodynet

**VERIFIED by research pass**, both from Shahid4u and from Lodynet's own id:
```
GET  https://vinovo.to/e/<code>            (UA + Referer required)
     → cookies, <meta name="token" content="…">, <meta name="file_code">, <meta name="noab" content="1">,
       <video data-base="https://fs-<id>.vincdn.net">
POST https://vinovo.to/api/file/url/<code>
     headers: Origin: https://vinovo.to, Referer, X-Requested-With: XMLHttpRequest, cookies
     body:    recaptcha=&token=<meta token>
     → {"status":"ok","token":"<code>/<sig>/<expiry>"}
GET  https://fs-<id>.vincdn.net/stream/<token>
     → 200, video/mp4, Accept-Ranges, ~1.3 GB; UA required (bare curl → 403)
```
Failure modes: missing `Origin` → `Invalid origin`; missing cookies → `Invalid csrf`; empty
`recaptcha` is accepted because the page sets `noab=1`. Token expiry ≈ 6 h.
Vinovo is also the **only host in this whole set with separate subtitles**: `embed.js` supports
on-demand `.srt`/`.vtt` via `/loadsub?u=`.

### 1.10 Rejected

- **EgyDead** (`tv11.egydead.live`): Cloudflare **managed challenge + Turnstile**; 403 to curl
  with or without a browser UA, and a real headless Chromium (with `--disable-blink-features=
  AutomationControlled` and `navigator.webdriver` patched) never obtained `cf_clearance`. Needs a
  solver service. Drop.
- **Byse family** (`bysevepoin.com`, `byseqekaho.com`, `bysetayico.com`): device attestation +
  SHA-256 proof-of-work + AES-256-GCM playback payload. No stream obtained even in real Chromium.
  It appears on Shahid4u, Wecima and MyCima, so it is the highest-leverage remaining unknown —
  but unverified whether it is solvable at all.
- **Cima4u** (`a.cima4u.cam`) and **3isk** (`3iskk.xyz`): 200 to curl but **the player JS is not
  served at all** (`/embed/<id>` 404, `video_info` returns `data: null`, no `<video>`/`<iframe>`).
  Broken, not protected. Cima4u also carries defacement pages and an injected popunder script.
  Worth a periodic re-check only.
- **MyCima** (`maycima.co`): trivial site chain (`search.php?keywords=` → `watch.php?vid=` →
  `embed.php?vid=`) but it terminates at a Byse host.
- `cinemana.shabakaty.cc`, `cee.buzz`: TCP-unreachable from here. `lodynet.co`: dead, redirects to
  an ad tracker. `cfu.cam`, `shed4u.cam`, `shahid4u.cc`, `wecima.tube`, `mycima.tv`,
  `mycima.live`, `wecima.cam/.live/.vip`, `wecima.xyz`, `cinemana.work`: parked or stubs.

---

## 2. Title resolution — how "press Play" finds the right thing

The app keeps its current TMDB search and detail pages. Resolution happens at Play time.

**Query candidates, in order:** TMDB `original_title` / `original_name` (Arabic for Arabic
content), then `title` / `name` (English), each with and without the year. Site search engines are
title-only and typo-tolerant (Cinemana Typesense, Akwam, Wecima), so no content noise.

**Normalisation (shared, pure, unit-tested):**
- strip Arabic diacritics (tashkeel) and tatweel
- normalise alef forms `أ إ آ` → `ا`, ta marbuta `ة` → `ه`, ya `ى` → `ي`
- Arabic-Indic digits → ASCII
- drop prefixes/suffixes: `فيلم`, `مسلسل`, `انمي`, `مشاهدة`, `تحميل`, `مترجم`, `مدبلج`,
  `اون لاين`, `كامل`, `الموسم …`, `الحلقة …`, `حلقة …`, `–`, `-`, punctuation
- collapse whitespace

**Scoring:** token overlap (Dice coefficient) on normalised titles, + year match for movies
(hard filter when the year is present in the site title), + category match (Arabic vs foreign vs
anime), + exact-prefix bonus. Pick the best; if the best score is below a threshold, or two
candidates are within a small delta, **show a disambiguation picker** (title + year + poster)
instead of guessing.

**Series mapping:**
- Resolve any one episode page, then read the whole series index from it (Cinemana renders the
  full index on every episode page; Akwam has a series page; Wecima has per-season URLs; AlooyTV
  has season blocks; FaselHD has `/seasons/<slug>` → `/series/<name>-الموسم-الأول`).
- Map TMDB `season_number` by reading the **label** (`موسم N`, `الموسم التاسع`, Arabic ordinals),
  never by arithmetic on internal ids.
- Map TMDB `episode_number` from `EP N` / `الحلقة N` / `-الحلقة-N` / `?key=` and normalise digits.
- Episode numbers restart at 1 per season on Cinemana; Ramadan series often have ambiguous season
  splits — fall back to the picker when labels do not match TMDB.
- Cinemana long seasons need `load_more_episodes` paging.

**Caching:** cache the *index* (series → season/episode → item id) per source with a short TTL, and
cache the *resolved page URL* per `tmdbId+season+episode` for the session. **Never cache stream
URLs** (24 h / 6 h tokens, per-request tokens, IP-bound URLs).

---

## 3. Player requirements

- **Play in the app's own player, not by navigating the webview to the stream.** `downet.net` and
  `dl365s.com` send `Content-Disposition: attachment`, and the player session blocks downloads, so
  a navigation fails. Reuse or extend the existing local player server pattern in
  `src/ipc/hianime.js` (HTML page + `hls.js` + `<video>`), with per-source request headers.
- **Per-source headers:** AlooyTV **requires** `Referer: https://bt.alooy-tv.xyz/` (otherwise it
  302s to an `archive.org` decoy video — a player that follows redirects plays the wrong file);
  `okstream.online` **forbids** any Referer; Vinovo requires a User-Agent; `downet.net` /
  `dl365s.com` / `cdnz.quest` / `ednlink.cddn.space` need nothing.
- **`http://` for `downet.net`** (invalid TLS) and treat `dl365s.com` as http-only too.
- **HLS specifics:** keep `nimblesessionid` and any `?t=…&s=…&e=…` query string on every segment
  request; do not proxy unless variants are relative *and* the host forbids a referer.
- **Expiry handling:** re-resolve on every play; on a mid-play 403/expired token, re-resolve and
  reload the source. FaselHD URLs are IP-bound — a VPN change invalidates them.
- **Subtitles:** these sources have **no separate subtitle tracks** (Arabic is burned in or the
  item is dubbed). Do not show a subtitle selector for them; keep the existing subtitle pipeline
  for the foreign providers. Exception: Vinovo supports `/loadsub?u=` `.srt`/`.vtt`.
- **Downloads:** MP4/HLS from these sources bypasses the `.m3u8` interceptor. Either implement a
  header-aware downloader for them or hide the download button for the Arabic group.

---

## 4. Server picker grouping

Add a `group` field to every entry in `src/utils/playerSources.mjs` and render grouped sections
with headers in the existing dropdown (`MoviePage.jsx` / `TVPage.jsx`, `source-dropdown`):

- **Arabic** (title-resolved, available for any title): Cinemana, Akwam, Mycima, AlooyTV, Wecima,
  FaselHD, Lodynet, Shahid4u.
- **Anime**: HiAnime, Vidnest (anime route), plus Cinemana's anime category (168305) if wanted.
- **Foreign** (TMDB-id embeds, already in PR #2): BingeAPI, VidSrc, VidLink, VixSrc, Vidfast,
  Aether, Vidrift, Vidnest, DeVideoSrc, Frembed, KinoHub.

Order within a group: most reliable first (Cinemana → Akwam → AlooyTV → Wecima → Mycima → FaselHD
→ Lodynet → Shahid4u). Group headers are plain labels; there is no `ar` locale in
`src/locales/` (de, en, es, fr, it, zh), so either add keys to all six files or use literal
labels to avoid i18n churn.

---

## 5. Automatic failover

Detect "no stream" from: resolver returns `null`/empty, `RE_RENDER_NOW`, HTTP 4xx/5xx, an expired
token, or a provider error event (BingeAPI posts `error`; the app already listens for provider
postMessage events). On failure try the next source in the same group, then the next group, and
remember the failure per title in the existing failover cache so the loop does not repeat. Today
failover exists only for the async HiAnime path (`MoviePage.jsx:455`, `TVPage.jsx:855`), which is
why every server currently has to be tried by hand.

---

## 6. Implementation prompt (execute this after compact)

Add an Arabic/general title-resolved source tier to Streambert. Constraints: free sources only, no
API keys, no headless browser, no Cloudflare solver, keep the existing visual style, lightweight
local verification only (`npm test`, `npx vite build`, `node --check`, `git diff --check`), push
with `git push --no-verify`. Base branch: `feat/player-sources` (PR #2).

**A. Main process — new `src/ipc/arabicSources.js`**

- Shared helpers: `fetchWithTimeout` (already exists in `src/ipc/subtitles.js`, reuse the pattern),
  browser-like UA constant, `normalizeArabicTitle`, `diceScore`, `decodeMaybeBase64` (handles the
  Wecima `aHR0c` prefix), `extractJsonLd(html)`, `parseSeasonLabel` (Arabic ordinals + `موسم N`),
  `parseEpisodeNumber` (Arabic-Indic digits).
- One resolver per source, each returning `{ url, kind: "mp4" | "m3u8", headers?, expiresAt?, subtitles? }`
  or `null`:
  - `cinemana`: Typesense search → best match → `Server.php` → parse shape 1/2/3/6, treat
    `RE_RENDER_NOW` as failure; season/episode index from the episode page + `load_more_episodes`.
  - `akwam`: search → `/series/` (Arabic ordinal season) → `/episode/` (`الحلقة-N`) → `/watch/` →
    JSON-LD `contentUrl`; rewrite to `http://`.
  - `mycima`: read `MycimaLiveSearch.endpoint` from the homepage → POST search → watch page
    `data-watch` (`edn_player` only) → `const videoUrl`.
  - `alooytv`: `/search?q=` → `/watch/<id>.html[?key=]` → `<source src>`; always send
    `Referer: https://bt.alooy-tv.xyz/`; **do not follow redirects** on the MP4 (decoy risk).
  - `wecima`: `/ajax/search-api.php?q=` → movie/serie page → decode `data-url` (prepend `aHR0c`) →
    prefer the `okstream.online` server → unpack the Dean-Edwards JW config → m3u8, no Referer,
    preserve the query string.
  - `faselhd`: `admin-ajax.php action=dtc_live` → watch page `player_token` → return the
    `video_player?player_token=…` URL with `kind: "webview"`; the renderer loads it in the webview
    and reads `jwplayer().getPlaylistItem().file` via injected JS.
  - `lodynet` / `shahid4u`: resolve to a `vinovo.to/e/<code>` URL, then run the shared Vinovo chain
    (`GET /e/<code>` → meta token + cookies + `data-base` → `POST /api/file/url/<code>` with
    Origin/Referer/XHR/cookies → `GET <data-base>/stream/<token>`); Shahid4u additionally needs the
    `/watch/resolve` POST with `X-CSRF-TOKEN`, `X-Requested-With`, `X-FP-Event-ID`, the session
    cookie, and must **never** use a `data-honeytoken` token.
- Resolve base domains at runtime from a small candidate list per source (they rotate), with a
  short negative cache.
- IPC: `resolve-arabic-source({ sourceId, tmdbId, type, title, originalTitle, year, season, episode })`
  and `list-arabic-episodes({ sourceId, seriesRef })`.

**B. Renderer**

- Extend `PLAYER_SOURCES` entries with `group`, `resolver: "arabic"`, `async: true`, and route them
  through the existing async flow (`resolvedPlayerUrl`) so progress tracking keeps working.
- For `kind: "mp4" | "m3u8"`, play in the app's own player page (local server + `hls.js` +
  `<video>`), never by navigating the webview. For `kind: "webview"` (FaselHD), load in the
  webview and inject the JW config hook.
- Group the source dropdown (Arabic / Anime / Foreign) with headers.
- Show a disambiguation picker when title matching is ambiguous; show which source was used.
- Implement automatic failover across sources on "no stream".
- Hide the subtitle selector for sources with no tracks; decide the download button behaviour.

**C. Tests** (`test/`, node runner, no network)

- Pure tests for `normalizeArabicTitle`, `diceScore`, `parseSeasonLabel`, `parseEpisodeNumber`,
  `decodeMaybeBase64` (with and without the `aHR0c` prefix).
- Fixture-based parser tests for each resolver shape (Cinemana `masterUrl`, HLS `const u=`,
  `acm.php` iframe, legacy `sources[].file` dump, `RE_RENDER_NOW`; Akwam JSON-LD; Mycima
  `videoUrl`; AlooyTV `<source src>`; Wecima base64 + packed JW config; Vinovo token JSON).
- Keep `npm test` green (currently 20 tests) and add the new ones.

**D. Verification**: `npm test`, `npx vite build`, `node --check` on every touched main-process
file, `git diff --check`. Packaging stays on GitHub Actions.

---

## 7. Risks and maintenance

- **Domain rotation** is constant (FaselHD, Shahid4u, Cima4u, Akwam, Mycima all moved in the last
  months). Resolve the base domain at runtime and keep a fallback list.
- **Tokens**: 24 h (downet/dl365s), ~6 h (Vinovo), per-request + IP-bound (FaselHD scdns). Never
  cache stream URLs; re-resolve on 403.
- **Sites break silently** (Cima4u and 3isk currently ship no player at all). Add a per-source
  health check and disable a source that fails repeatedly.
- **Byse hosts** are the main unresolved blocker for Shahid4u/Wecima/MyCima coverage; treat them as
  unsupported until proven.
- **No subtitle tracks** on these sources — Arabic is burned in. The app's subtitle pipeline stays
  relevant only for the foreign providers.
- These are unofficial sources, the same posture as the providers the app already embeds.

---

## Verified fixes — 2026-12-22

Verified live against the sites (no fixtures) with the desktop resolver.

### 1. FaselHD: a season link whose slug carries no ordinal

`/seasons/مسلسل-dexter-resurrection` links to its seasons as

* `/series/dexter-resurrection` — **season 1**, no ordinal anywhere in the slug
* `/series/مسلسل-dexter-resurrection-الموسم-الثاني` — season 2

`parseFaselSeasons` could only number a link from its slug, so season 1 came
back as `number: null`; `pickSeason` needs an exact number (or a single
unnumbered block), so the season-1 page was never opened and the hub's own
episode list — which is season 2 — did not match either. Result: *"This stream
could not be played"*, for a title the site carries.

Fix: a season link whose ordinal is unknown is opened, and the page decides
which season it is (`parseFaselPageSeason`: the season its own episode slugs
carry, else its own heading). A page that names another season is never
played. `test/arabic-sources.test.mjs` covers both the recovery and the
refusal.

### 2. Every provider: punctuation in the search query

MyCima's `/filtering/` answers a query containing a colon with its **unfiltered
home page** (13 navigation links) instead of results: `Dexter: Resurrection`
finds nothing, `Dexter Resurrection` finds all 19 episodes of both seasons.
The query builder now adds a colon-free search variant (`:` and `：`) while
retaining the original query. The candidate list still uses the unmodified
title, so search punctuation cannot lower the match score or merge distinct
titles. Dots, dashes and underscores stay (`S.W.A.T.`, `Spider-Man`).

### 3. Every m3u8 provider: a media playlist was verified as if it were a master

`verifyStream` took the first non-comment line of the playlist, fetched it and
parsed **its body as a playlist**. For a media playlist that line is a segment,
so the resolver requested a URL built from the segment's bytes, got a 400 and
declared a perfectly good stream dead. This is what made MyCima fail even
after its search worked (govid serves a media playlist).

Fix: the fetched entry is only parsed as a playlist when its body starts with
`#EXTM3U`; otherwise it is a segment that was served, which is the proof the
check was after.

### 4. AlooYTV moved to a new site

`n.alooytv19.xyz` and the old landing now redirect to a landing page that links
to a static site at `https://w.ilooytv.xyz`. Its search page renders results
with JavaScript; the catalogue search is
`GET /home/autocompleteajax?term=<query>` (JSON, five items). The watch page
keeps the old shape (`<source src>`, `<div class="season">`, `?key=` episodes),
so only the search and the seeds changed.

### 5. Internal servers

A watch page's servers now travel with the resolved stream:
`servers: [{ id, label, url }]`, `serverId`, `serverLabel`, `pageUrl`, and two
calls — `list-arabic-servers` and `resolve-arabic-server` — re-read the page
and resolve one named server. Providers: MyCima/Wecima (`data-watch` list with
the page's own names), FaselHD (`سيرفر المشاهدة #01`…), Shahid4u (the names its
watch page carries). Cinemana, Akwam and AlooYTV serve one stream and have no
list. Several of the listed servers are dead at any moment — the page lists
what its embed hosts answer with — so the picker marks the one playing and a
failed switch leaves the current stream alone. FaselHD's temporary JW link is
checked before the current stream is replaced. If a selected page's link tokens
rotate, the refreshed name-based list is used; a missing name reports unavailable
instead of silently selecting the first entry.

The switch and verification calls are restricted to watch pages already resolved
in the requesting renderer frame. Server embed URLs are kept in the main process
and are not returned through IPC.

### 6. Provider directory

`src/ipc/arabicProviders.json` holds every seed, landing and `enabled` flag.
It ships inside the app and is refreshed from the repository at most once a
day (`If-None-Match`, so an unchanged file costs one 304), validated, stored
(userData on desktop, localStorage on TV) and used from then on. Anything
invalid, unreachable or older than the built-in copy is ignored. Settings →
Sources shows the version, where it came from, and a manual *Update now*.
