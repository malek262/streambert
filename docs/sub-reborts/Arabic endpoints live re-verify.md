# Arabic streaming sources — LIVE verification

**Date:** 2026-12-10 (verified today from this machine, bare `curl`, no browser, no cookies)
**Scope:** the 8 title-scraped providers in Streambert (`docs/ARABIC_SOURCES_REPORT.md`, dated 2026-12-03)
**Method:** `curl -m 25` with
`UA: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36`
and `Accept-Language: ar,en-US;q=0.9`. Raw bodies saved under `/tmp/opencode/research-arabic/<provider>/`.
No repository file was modified.

Legend: **VERIFIED** = response captured and quoted in this report today. **UNVERIFIED** = could not be confirmed today (reason given).

---

## 0. TL;DR — what a maintainer must act on

1. **Two domains rotated:** `mycima.house/.living/.tours` → **`mycima.directory`**; `web12318x.faselhdx.life` → **`web121012x.faselhdx.life`**. `wecima.sbs` is **dead (Cloudflare 522)**; the live Wecima is **`wecima.energy`**. `shahied-4u.net` is **dead (522)**; live is **`shahid4u.top`**.
2. **Three of the eight documented search techniques are wrong today:** AlooyTV (`?s=` is *ignored*, returns the homepage byte-for-byte), Mycima (`window.MycimaLiveSearch` no longer exists), Wecima (`/ajax/search-api.php` is 404). All three have verified replacements below.
3. **Akwam has a complete, deterministic title index in its sitemap** (`sitemap/series-0.xml`, 5 722 series with `<image:title>`), which removes the relevance problem that makes `/search?q=` unusable for matching. This is the single biggest win in this report.
4. **No provider exposes a TMDB or IMDb id** on a title page (except Shahid4u, which has spam pages *named* "... — The Movie Database (TMDB)" that still carry no id). Year is available on Akwam's movie page ("سنة : 2023") and in Wecima's JSON (`"year"`).
5. **Three providers re-verified end-to-end today:** Cinemana (m3u8 → 200), Akwam (MP4 → 206), AlooyTV (MP4 → 206, decoy confirmed). Wecima's player host `akhbarworld.online` is **down (522)**; Mycima's player moved to `govid.live` and is JS-obfuscated; FaselHD is still JW-obfuscated; Shahid4u now serves an empty servers list and blocks `admin-ajax.php` with a JS interstitial.

---

## 1. Domain status (VERIFIED today)

| Provider | Documented domain(s) | Result today | Verdict |
|---|---|---|---|
| Cinemana | cinamana.online, cinamana.cc, cinemana.cc, cinemana.vip | all **200** → redirect to `https://cinamana.online/main/` | **OK** (all four aliases land on the same site) |
| Akwam | akwam.ss, akwam.us | `akwam.ss` **200**; `akwam.us` **200** → `http://click-v4.junimedclk.com/click?...` (ad tracker) | `akwam.ss` OK; **`akwam.us` is dead/parked** |
| AlooyTV | bt.alooy-tv.xyz | **200**, 205 456 B | **OK** (official new front `aloooytv.com` also 200) |
| Wecima | wecima.sbs | **522** (empty body) | **DEAD** |
| Wecima (new) | — | `wecima.digital` 200 → `https://wecima.energy/` 200, `<title>وي سيما WeCima ...` | **LIVE: `wecima.energy`** |
| Mycima | mycima.house, mycima.living, mycima.tours | `.house` → `mycima.fly` **403** (Cloudflare); `.living`/`.tours` → **`mycima.directory` 200** | **LIVE: `mycima.directory`** |
| FaselHD | web12318x.faselhdx.life, faselhd.pro, faselhd.club | all redirect to **`https://web121012x.faselhdx.life/` 200** | **MOVED: `web121012x`** |
| Lodynet | lodynet.watch | **200**, 121 001 B | **OK** (assets/CDN now on `lodynet.top`) |
| Shahid4u | shahied-4u.net, shahed4u.im | both → `https://shhed4u.net/` **522** | **DEAD** |
| Shahid4u (new) | — | `shahid4u.top` **200**, 179 779 B, `<title>شاهد فور يو` | **LIVE: `shahid4u.top`** |

Extra dead/parked probes (do not use): `shahid4u.cam` (000), `shahid4u.cc` (000), `shed4u.cam` (parking page), `shahed4u.cam` (27484 B, empty `<title>`), `wecima.cam` ("this domain is for sale"), `wecima.live` (Namecheap parking), `wecima.vip` (ad tracker), `wecima.xyz`/`wecima.cloud` (parking), `wecima.skin` → `mycinma.media` (an **FMovies clone**, different catalogue), `wecima.autos` (for sale), `wecima.art/.online/.cfd` → `alliance4creativity.com/watch-it-legally` (anti-piracy redirect), `shahid4u.here` (Cloudflare "Just a moment", 403).

---

## 2. Per-provider findings

### 2.1 Cinemana — `https://cinamana.online` (VERIFIED end-to-end)

**Search (unchanged and still the best):**
```
POST https://cinamana.online/wp-admin/admin-ajax.php
Content-Type: application/x-www-form-urlencoded
action=typesense_search&q=<query>&page=<n>
```
No UA, cookie, referer or nonce required. 48 hits per page; `page=2` works. Raw file: `cinemana/q1.json` … `q12.json`, `q6_p2.json`.

Response shape (`cinemana/q3.json`):
```json
{"facet_counts":…, "found":1, "out_of":210756, "page":1,
 "hits":[{"document":{"created_at":1699531111,"id":"1953848",
   "image":"https://cinamana.online/wp-content/uploads/2026/04/23de45b7d756d51c7fde866b1a148547.jpg?v=2",
   "title":"فيلم Oppenheimer 2023 مترجم",
   "url":"https://cinamana.online/watch=1953848/"},
  "highlight":{"title":{"matched_tokens":["Oppenheimer"],"snippet":"فيلم <mark>Oppenheimer</mark> 2023 مترجم"}},
  "text_match":578730123365187705}]}
```

**Counts (page 1, `found` = total matches):**

| query | found | page-1 hits | top hit |
|---|---|---|---|
| باب الحارة | 350 | 48 | `باب الحارة الموسم الثالث عشر الحلقة 31 …` |
| الهيبة | 61 | 48 | `الهيبة: رأس الجبل الحلقة 30` |
| Oppenheimer | 1 | 1 | `فيلم Oppenheimer 2023 مترجم` → `/watch=1953848/` |
| Oppenheimer 2023 | 1 | 1 | same id |
| Interstellar | 1 | 1 | `فيلم Interstellar 2014 مترجم` → `/watch=2253861/` |
| Breaking Bad | 102 | 48 | `فيلم Raygun: Breaking Badly`, then `مسلسل Breaking Bad الموسم الخامس – الحلقة N` (θ rank 3+) |
| The Last of Us | 18 | 18 | `فيلم Grounded II: Making the Last of Us Part II 2024` … `مسلسل The Last of Us الموسم الثاني – الحلقة 7` (rank 4) |
| One Piece | 1 263 | 48 | `مسلسل Lego One Piece …`, then `أنمي One Piece – الحلقة 1180` (current, 2026) |
| ون بيس | 531 | 48 | **garbage** — `مسلسل انت من احببت الحلقة 27` (no One Piece in the first 8) |
| الحفرة | 351 | 48 | `جرس إنذار: الحفرة`, then `الحفرة الجزء الرابع الحلقة 129 …` |
| Breaking Bad season 1 | 101 | 48 | ignored the season token (`num_tokens_dropped` semantics) |
| الهيبة الموسم الرابع | 3 | 3 | only `الهيبة جبل الموسم الخامس …` — the season token **narrows wrongly** |

**Answers**
- Latin **and** Arabic titles both work; matching is typo-tolerant: `q=Oppenhimer` → `found:1`, `فيلم Oppenheimer 2023 مترجم` (`cinemana/typo.json`). Partial titles work (`Interstell` would match).
- Shape: **PER-EPISODE page.** There is no series/season post; each hit is one episode (`… الحلقة 30`) or one movie (`فيلم … 2023`). Series index lives inside every episode page (documented, still true: `season-trigger` → `season-wrapper`).
- Pagination: yes, `page=<n>`, 48/page, `found` is the true total. Not capped (page 2 of "Breaking Bad" returns `الحلقة 8…4`).
- Season/episode in query: **do not**. Typesense drops/weights the token unpredictably; `الهيبة الموسم الرابع` returned only 3 wrong-season rows. The right move is: search the bare title, then read the index from any episode page and match on the `موسم N` / `الحلقة N` labels.
- Arabic transliteration is unsafe: `ون بيس` does not find One Piece. Always query the Latin or the site's own Arabic title.
- TMDB/IMDb: **none.** `grep -oiE '(tmdb|themoviedb|imdb|tt[0-9]{7})'` on `cinemana/watch_oppenheimer.html` = 0 hits.
- Better mechanism: none needed; Typesense is the best structured search in this set. (WP REST `?search=` exists but matches post content and is noisier.)

**Stream (re-verified today):** `POST /wp-content/themes/EEE/Inc/Ajax/Single/Server.php` `post_id=1953848` → 200, 25 180 B HTML containing
```js
masterUrl = "https://master.c.scdns.io/stream/v2/818ykKmyWU6XzATlgDfG0A/1796930173/normal/0/185.244.36.179/yes/d721cfdb2aa69bb4c455a56d0b2f50f0/www.faselhd.cc/master.m3u8"
```
FETCH → **200, `application/vnd.apple.mpegurl`**, 938 B, variants absolute:
```
#EXT-X-STREAM-INF:BANDWIDTH=2251732,RESOLUTION=1920x1080,FRAME-RATE=23.976,CODECS="avc1.640028,mp4a.40.2"
https://r467--3xa1wlsd.c.scdns.io/stream/v1/hls/…/160_hd1080b_playlist.m3u8
```
Note the URL is **IP-bound** (`185.244.36.179` = this machine) and timestamped — as documented.

---

### 2.2 Akwam — `https://akwam.ss` (VERIFIED end-to-end + new sitemap technique)

**Documented search still works but is the wrong tool:**
```
GET https://akwam.ss/search?q=<urlencoded>[&section=movie|series|show|program|mix|game][&year=YYYY][&page=N]
```
**Ordering is newest-first by post id, not relevance.** "باب الحارة" returns `Akane-banashi` (id 5596) first and `باب-الحارة-الموسم-الثالث-عشر` (id 4136) only at rank 8; "Breaking Bad" does **not** contain Breaking Bad on page 1 at all (23 items: `Spa Weekend`, `Angel and the Badman`, …). `q=Breaking` alone puts `Breaking Bad الموسم الخامس` at rank 12.

Per-query page-1 item counts (`class="entry-title"`): باب الحارة 24, الهيبة 5, Oppenheimer 4, **Oppenheimer 2023 23 (all noise — the year token matches everything)**, Interstellar 1, Breaking Bad 23, The Last of Us 24, One Piece 24, ون بيس 17, الحفرة 12.

`year` filter **does** work and is the only reliable narrowing:
```
GET /search?q=interstellar&section=movie&year=2014
→ 1 hit: https://akwam.ss/movie/248/interstellar-2  Interstellar
```
Pagination `&page=2` works (verified on باب الحارة, page 2 = all 8 seasons).

**Result shape:** `/series/<id>/<slug>` is a **SEASON page** (one season per post, e.g. `series/59/breaking-bad-الموسم-الاول`), `/movie/<id>/<slug>` a movie, `/shows/…` TV shows. 9 episodes listed on `series/3911/the-last-of-us-الموسم-الاول`.

**BETTER MECHANISM — sitemap title index (VERIFIED, recommended):**
```
GET https://akwam.ss/sitemap.xml                     (32 child sitemaps)
GET https://akwam.ss/sitemap/series-0.xml            2 129 335 B — 5 722 <loc> + 5 722 <image:title>
GET https://akwam.ss/sitemap/movies-0.xml            3 350 647 B — 10 000 entries
GET https://akwam.ss/sitemap/movies-1.xml              436 510 B — 1 293 entries
```
Entry shape:
```xml
<url><loc>https://akwam.ss/series/59/breaking-bad-الموسم-الاول</loc>
 <priority>0.9</priority><lastmod>…</lastmod><changefreq>daily</changefreq>
 <image:image><image:loc>https://img-akwam.dl365s.com/uploads/…jpeg</image:loc>
  <image:title>Breaking Bad الموسم الاول</image:title></image:image></url>
```
Matching against this index is exact and complete: `باب الحارة` → 13 series (seasons 1–10,12,13 + `ج11`), `الهيبة` → 3, `Breaking Bad` → seasons 1–5, `الحفرة` → 4 parts, `The Last of Us` → `series/3911/the-last-of-us-الموسم-الاول`, `One Piece` → `series/583/one-piece-2` + seasons, `ون بيس` → 2 dubbed seasons. **Download once (≈5.9 MB for series+movies), cache, and re-fetch daily**; no relevance guessing, no pagination, and the title carries the season ordinal.

**TMDB/IMDb: none.** Movie page `/movie/9286/oppenheimer` has `سنة :  2023` and no `tmdb|imdb|tt0` match.

**Stream (re-verified today):** `series/3911` → `/episode/73925/…/الحلقة-9` → `/watch/135767/…` →
```json
"contentUrl":"https://s302d2.dl365s.com/download/1797007643/6b1ad79b15176/The.Last.Of.Us.S01.E09.1080p.WEB-DL.AKWAM.mp4"
```
`Range: bytes=0-1000` → **206, `application/octet-stream`**, `Content-Length: 902237240`, `Accept-Ranges: bytes`, `Content-Disposition: attachment`. **Drift:** `https://` now works (the 2026-12-03 report said `https://` failed TLS); the filename embeds `S01.E09` — useful for matching.

---

### 2.3 AlooyTV — `https://bt.alooy-tv.xyz` (VERIFIED end-to-end)

**The documented technique is broken.** `GET /?s=Oppenheimer` returns **byte-identical to the homepage** (`cmp` → identical, 205 456 B, `<title>مسلسلات alooytv joootv`). `?s=` is ignored.

**Working search:**
```
GET https://bt.alooy-tv.xyz/search?q=<query>      (form action on the site itself: method=get action="https://bt.alooy-tv.xyz/search")
```
Result cards are `href="https://bt.alooy-tv.xyz/watch/<12-char>.html"`. No results → literal `<h4>Nothing found by "Oppenheimer"</h4>` (`alooy/search_oppen.html`).

| query | results |
|---|---|
| باب الحارة | 2 — `باب الحارة 13`, `باب الحارة` (`/watch/ijv9nk6ztkey.html`, `/watch/fyp209hl26j2.html`) |
| الهيبة | 2 — `الهيبة رأس الجبل`, `فيلم: الهيبة` |
| Oppenheimer / Oppenheimer 2023 | **0** (`Nothing found`) |
| Interstellar | 0 |
| Breaking Bad | 0 |
| The Last of Us | 0 |
| One Piece | 1 — `One Piece S02` (`/watch/ydhbjtyw3gt5.html`) |
| ون بيس | 0 |
| الحفرة | 2 — `جرس إنذار: الحفرة`, `الحفرة` (`/watch/ngk4zepgmhq8.html`) |

Answers: Latin + Arabic both, but the catalogue is Arabic/Gulf/Turkish only — no Western films. No pagination (≤2 results). Result is a **series page with all episodes inline** (`Ep#1…`, and `s 13` season label, `?key=<12 hex>` per episode). `?key=` selects the episode. No TMDB/IMDb.

Autocomplete JSON exists but is useless for matching: `GET /home/autocompleteajax?q=Oppenheimer` → 200, `application/json`, but returns unrelated rows (it expects a different param / prefix):
```json
[{"title":" ما تراه ليس كما يبدو - بتوقيت ٢٠٢٨","type":"TV-Series","image":"https://bt.alooy-tv.xyz/uploads/video_thumb/1549.jpg","url":"https://bt.alooy-tv.xyz/watch/wb67b14tamq4.html"}]
```

**Stream (re-verified today):** `/watch/ijv9nk6ztkey.html?key=6b032de997c5` →
```html
<source src="https://vid6.zvde-dsn-01.xyz/file/wp-alooytv/uploads/ramadan2023/bab-alharah13/01.jpg" type="video/mp4" />
```
**Drift:** the host is now `vid6/vid7/vid8.zvde-dsn-01.xyz` (was `vid8.2026-ss.xyz`), and the file **extension is `.jpg` but the bytes are MP4**:
```
$ curl -r 0-63 -H 'Referer: https://bt.alooy-tv.xyz/' <url>
00000000: 0000 0020 6674 7970 6973 6f6d 0000 0200  ... ftypisom....
```
`Content-Type: image/jpeg`, `Content-Length: 449961274`, Backblaze B2 headers (`x-bz-file-name`), `Range` → **206**. The decoy is still armed: **no `Referer` → 302 `https://archive.org/download/aloo-ytv-fake-sites-direct-wide-phone/AlooYTV-fake-sites-direct-wide-phone.mp4`** and following it plays a 206 `video/mp4` decoy. A player must not follow redirects and must force `Referer`. Do **not** trust the extension or the content-type.

---

### 2.4 Wecima — `https://wecima.energy` (search VERIFIED; stream NOT verified)

**`wecima.sbs` is dead (522).** The live site is a WordPress theme `arabseed`, and its search is a nonce-protected admin-ajax action (found in `wp-content/themes/arabseed/UI/Assets/js/wecima-pro.js`):
```js
searchXhr = $.ajax({ url: cfg.ajax, type:'POST', dataType:'json',
  data: {action:'wecima_live_search', nonce:cfg.nonce, q:q} });
```
`cfg` is inline on the homepage (`home_wecima.energy.html`):
```html
<script id="wecima-pro-js-extra">
var WecimaPro = {"ajax":"https://wecima.energy/wp-admin/admin-ajax.php","nonce":"64793ae399","home":"https://wecima.energy/","loggedIn":"","searchMin":"2"};
</script>
```
**Exact working request (VERIFIED):**
```
GET  https://wecima.energy/                     → scrape WecimaPro.nonce
POST https://wecima.energy/wp-admin/admin-ajax.php
     action=wecima_live_search&nonce=<nonce>&q=<query>
     (X-Requested-With: XMLHttpRequest, Referer: https://wecima.energy/)
```
The documented `/ajax/search-api.php?q=` is **404** (nginx). `/search?q=` is **404**. `/?s=<q>` returns a WP search page but with **zero result cards** for these titles even when the ajax returns hits (use the ajax, or the `/?s=` HTML card list, never `/search?q=`).

Response (`wecima/q1.json`):
```json
{"success":true,"data":{"items":[
 {"id":1288004,"title":"مشاهدة مسلسل باب الحارة 13 الموسم 13 الحلقة 30",
  "url":"https://wecima.energy/مشاهدة-مسلسل-باب-الحارة-13-الموسم-13-الحلق-30/",
  "image":"…","year":"2023","quality":"720p WEB-DL","type":"…"}]}}
```

| query | items | note |
|---|---|---|
| باب الحارة | 8 | per-episode, S13 E26–31 |
| الهيبة | 8 | per-episode, `رأس الجبل` |
| Oppenheimer, Oppenheimer 2023, Interstellar | **0** | ajax 0 **and** `/?s=` 0 cards |
| Breaking Bad, The Last of Us | **0** | 0 on both endpoints |
| One Piece | 8 | `One Piece S02` episodes |
| ون بيس | 1 | matches because the site title is `انمي ون بيس One Piece` |
| الحفرة | 1 | only `فيلم جرس إنذار: الحفرة` |

**Answers:** Latin and Arabic both; **partial titles work, but multi-word phrases fail** — `q=الهيبة الموسم الرابع` → **0 items** (`wecima/season.json`). It is AND-style exact matching, so send the bare title only. Results are **PER-EPISODE pages** (`… الموسم 13 الحلقة 30`). The ajax is hard-capped at **8 items, no pagination**; `/?s=` HTML is capped too (`paged=2` and `/search/<q>/page/2/` are both **404** — `wecima/pg2.html`). No TMDB id; the page only prints a rating: `<p dir="auto"> IMDB 7.0 / 10 </p>`.

**Stream — UNVERIFIED.** The server list changed shape:
```html
<li data-watch="https://akhbarworld.online/?my_player=Jxne2HSd" class="ISActive hoverable activable">
```
(was `mycima-my.com/?edn_player=…` / base64 `data-url` with the `aHR0c` trick). That host is **522 today**, for both buttons, so nothing is fetchable. `wecima.skin` → `mycinma.media` is a **different** FMovies-clone catalogue, not the same backend.

---

### 2.5 Mycima — `https://mycima.directory` (search VERIFIED; stream NOT verified)

`window.MycimaLiveSearch` and `/Ajaxt/Searching.php` are **gone**. The site is now WordPress + theme `arabseed` with a **POST form to `/filtering/`** (`home.html`):
```html
<form method="POST" action="https://mycima.directory/filtering/">
  <input type="text" name="keywords" placeholder="إبحث فى ماي سيما" />
  <input type="hidden" name="Rated"/><input type="hidden" name="genre"/>
  <input type="hidden" name="release-years"/><input type="hidden" name="category"/> …
```
**Exact working request (VERIFIED):**
```
POST https://mycima.directory/filtering/
Content-Type: application/x-www-form-urlencoded
keywords=<query>
Referer: https://mycima.directory/
```
Important: **`GET /filtering/?keywords=` is blocked by Cloudflare** (403 "Just a moment"), while **POST to the same path is 200**. `GET /?s=` is also CF-403.

Cards: `<a href="https://mycima.directory/<slug>/" title="<exact title>">`.

| query | cards | sample |
|---|---|---|
| باب الحارة | 24 | `مسلسل باب الحارة 13 الحلقة 31 الحادية والثلاثون والاخيرة` … `الحلقة 8` |
| الهيبة | 24 | `مسلسل الهيبة - راس الجبل الحلقة 30 …` |
| Oppenheimer | 1 | `فيلم Oppenheimer 2023 مترجم` → `/فيلم-oppenheimer-2023-مترجم/` |
| Oppenheimer 2023 | 1 | same |
| Interstellar | 1 | `فيلم Interstellar 2014 مترجم` |
| Breaking Bad | 24 | `مسلسل Breaking Bad الموسم الخامس الحلقة 13 مترجمة` … |
| The Last of Us | 16 | `مسلسل The Last of Us الموسم الثاني الحلقة 7 مترجمة` … |
| One Piece | 24 | `انمي ون بيس One Piece الحلقة 1180 مترجمة` … |
| ون بيس | 24 | identical — the Arabic transliteration **works here** |
| الحفرة | 24 | `مسلسل الحفرة الموسم الثالث الحلقة 80 مدبجة` … |

**Answers:** both scripts, relevant ordering (unlike Akwam), partial titles work. Shape: **PER-EPISODE**. **No pagination** — `page=2` in the POST returns the identical 24 cards (`mycima/q1_p2.html`), so the cap is 24 per query. (The 2026-12-03 report's "0 results for باب الحارة" is obsolete: it returns 24.) No TMDB/IMDb on the movie page.

**Stream — UNVERIFIED (changed).** Server buttons:
```html
<li data-watch="https://govid.live/play/=0TPBJjUJZmU1cndvkzQ6ZDTJJTOzdmR1BDWGdzQJlTbQRkS5NnNjlkTrdWWykHblZTbZhlQH9Ub5IHVpFmaqhDdZVDSC1mY1hUUhRleqlnVqJkWJVVZ4FTxb1nCLBRtaKp+xarSBG4S/">
```
`govid.live` returns 200 but is a sandbox/redirect shell (`<title>Full Page iFrame (PHP Base64)</title>`, 31 459 B, iframe `https://mycima.help/`, and a `setTimeout` that rewrites `location` to `https://mycima.red/`). The `=` payload is **not** plain or reversed base64 (decoded bytes are not a URL). Getting the stream now needs real JS or a redirect cycle; the documented `ednlink.cddn.space/…mp4` path no longer exists on this page.

---

### 2.6 FaselHD — `https://web121012x.faselhdx.life` (search VERIFIED; stream obfuscated as before)

Domain moved (see §1). Search unchanged and working:
```
POST https://web121012x.faselhdx.life/wp-admin/admin-ajax.php
Content-Type: application/x-www-form-urlencoded
action=dtc_live&trsearch=<query>
```
HTML fragment, `<div class="postDiv"><a href="…"><div class="imgdiv-class">…<img alt="<title>">`.

| query | items | note |
|---|---|---|
| باب الحارة | **0** (32-byte body) | not carried / not in this query |
| الهيبة | **0** (32-byte body) | |
| Oppenheimer | 1 | `فيلم Oppenheimer 2023 مترجم` → `/movies/فيلم-oppenheimer-2023-مترجم` |
| Oppenheimer 2023 | 1 | same |
| Interstellar | 1 | `/movies/1فيلم-interstellar-2014-مترجم-vt` |
| Breaking Bad | 4 | `…/seasons/breaking-bad-all-seasons`, + `Raygun: Breaking Badly`, `El Camino`, `The Bad Guys: Breaking In` |
| The Last of Us | 4 | `…/seasons/مسلسل-last-us` (rank 4), 2 docs + `Last Take` |
| One Piece | 12 | `…/seasons/مسلسل-one-piece`, 3 `/anime/…`, 2 `/anime-movies/…` |
| ون بيس | 12 | **all noise** (`The Canvas`, `Color Book`, `Diamond no Ace` …) |
| الحفرة | **429 Too Many Requests** on first try; retried → 5 noise items (`Cold Prey 3`, `Teacher`, …) | |

**Rate limiting is real:** after ~8 rapid `dtc_live` calls the endpoint returns **429** (empty body); it recovered after a few seconds. The app must throttle (≈1 req/s) and retry on 429.

**Answers:** Latin + Arabic; no phrase/season semantics (season is a separate `/seasons/<slug>` post). Shape: `/movies/<slug>`, `/seasons/<slug>` (**season-collection page** listing `/episodes/<slug>`), `/anime/…`, `/anime-movies/…`. **Drift:** the episode page now links `/episodes/…` directly from `/seasons/<slug>`; the documented `/series/<name>-الموسم-الأول` hop is no longer needed, and every episode slug embeds `الموسم-الخامس-الحلقة-1` (season *and* episode in the slug). Search is fuzzy/noisy (adds unrelated titles) and has **no pagination**. Site search `/?s=` returns `<title>لقد بحثت عن - فاصل إعلاني</title>` with no result links (useless). No TMDB/IMDb.

**Stream — obfuscated, unchanged in kind.** Episode page carries `player_token=` twice (URL-encoded, 250+ chars). `GET /video_player?player_token=…` → 200, 92 843 B, JW Player 8.33.2, but the config is `javascript-obfuscator`-mangled:
```js
master.c'+_0x31002b(-0x8 …
file': link}])
```
No plain `m3u8`/`mp4` in the HTML — still requires running the page (webview) and hooking `jwplayer().setup()`.

---

### 2.7 Lodynet — `https://lodynet.watch` (search VERIFIED, weak; stream NOT verified)

Two endpoints, both verified:

```
GET  https://lodynet.watch/?s=<query>        → 302 → https://lodynet.watch/search/<query>/
GET  https://lodynet.watch/wp-content/themes/Lodynet2020/Api/RequestSearch.php?value=<query>
GET  https://lodynet.watch/wp-json/wp/v2/posts?search=<query>&per_page=10
```
`RequestSearch.php` is an **autocomplete**, not a search — it returns `[query, [items]]`, and it is fuzzy to the point of uselessness:
```json
[ "باب الحارة",
  [ {"Title":"مسلسل علي بابا مترجم",
     "Url":"category/مسلسل-علي-بابا-مترجم",
     "Category":"مسلسلات هندية",
     "Cover":"https://lodynet.top/wp-content/uploads/2023/02/علي-بابا52415.jpg"} ] ]
```
`value=الهيبة` → `["الهيبة", []]`, `value=الحفرة` → `["الحفرة", []]`, `value=Oppenheimer` → `["Oppenheimer", []]` (`lodynet/api.json`).

`/?s=` renders a WP search page whose *main* result list is loaded client-side: the HTML contains only the sidebar/latest grid (the same 57 links for every query), plus a paginated `/search/<q>/page/N`. `wp-json/wp/v2/posts?search=` works and returns titles+links, but it searches **post content**, so `search=الهيبة` returns `Pushpa: The Rule – Part 2` and `search=باب` returns unrelated dubbed series.

| query | verdict |
|---|---|
| باب الحارة / الهيبة / الحفرة / Oppenheimer / Interstellar | **no relevant result** on any of the three endpoints |
| Breaking Bad / The Last of Us / One Piece | only unrelated matches via `wp-json` |

**Answers:** both scripts, but the catalogue is Indian/Turkish dubbed series and the engine does not rank by title. Shape: **flat per-episode posts** (`مسلسل هوس مترجم الحلقة 125`); season/episode only in the slug/title. No pagination on the API; `/search/<q>/page/N` exists. No TMDB/IMDb.

**Stream — NOT verified today, changed.** The documented inline server list is now **empty**:
```js
PostData = { ServersWatch: [], ID: 400995, Type: 1, FirstServerWatch: { ID: 0 } };
```
`window.PageData` + `script_single.js` populate it later (`SwitchServer()` does `atob(item.Embed)` and special-cases server ids 73 / 116413 with `PageData.TokenPlus1` / `TokenVidlo`). `Api/RequestReact.php?post=400995` → `true` (4 bytes, `text/plain`). `Api/RequestServersDownload.php` exists in the bundle but was not driven to a result. So the old "base64 `Embed` in the HTML" path is **gone**; resolving needs JS or reverse-engineering `RequestServersDownload`, which I did not complete.

---

### 2.8 Shahid4u — `https://shahid4u.top` (search VERIFIED; stream NOT verified)

`shahied-4u.net`/`shahed4u.im` → `shhed4u.net` **522** (origin down; `http://` 301). Live mirror: **`shahid4u.top`** (WP theme `s`). The documented `/search?s=` is **404**; the real endpoint is WP pretty search:
```
GET https://shahid4u.top/?s=<query>       → 302 → https://shahid4u.top/search/<query>/
GET https://shahid4u.top/search/<query>/page/2      (pagination works)
```
(Do **not** follow `/search?s=` — 404 with a 0-byte body.) Note the space-separated queries paginate as `/search/باب+الحارة/page/2`.

Results are per-episode posts. Titles read from the results block `نتائج البحث المتعلقة بـ: <q>`:

| query | page-1 items | sample |
|---|---|---|
| باب الحارة | 8 | `مشاهدة مسلسل باب الحارة موسم 13 حلقة 31 والاخيرة` → `/مشاهدة-مسلسل-باب-الحارة-موسم-13-حلقة-31-وال/` |
| الهيبة | 8 | `مشاهدة مسلسل الهيبة الجزء الرابع الحلقة 27 … ( الرد )` |
| Oppenheimer | 3 | `مشاهدة فيلم Oppenheimer 2023 مترجم`, `… مدبلج`, plus a spam post `Oppenheimer (2023) — The Movie Database (TMDB)` |
| Interstellar / Breaking Bad | **0** | empty result block |
| The Last of Us / الحفرة | 0 | |
| One Piece | 8 | `مشاهدة مسلسل One Piece موسم 1 حلقة 8 والاخيرة` …, + TMDB-named doc pages |

**Answers:** both scripts; phrase must be a real post title (Breaking Bad genuinely absent). Shape: **PER-EPISODE post** (`/مشاهدة-مسلسل-…-حلقة-N/`), and that page renders the **whole episode list** of the series (`ul.episodes-list` with `الحلقة 31 …`). Pagination: `/search/<q>/page/N` (page 2 verified, 32 links incl. `باب-الحارة-12-الحلقة-26`). No `/film/…` or `/watch/<slug>` URLs any more. **No TMDB id**, despite the spam title: `grep -oiE '(tmdb|themoviedb|imdb|tt[0-9]{7})'` on `shahid4u/tmdb_page.html` finds only `image.tmdb.org/t/p/w220_and_h330_face/caUI7YlhVXykFWQ7Ul7RQ2wQRpv.jpg` and CSS class names — no numeric id, no `tt0…`.

**Stream — NOT verified, blocked.** The server list is now dynamic and empty in HTML:
```html
<div class="scroll-list w-servers-list"><ul class="servers-list">
  <!-- إضافة السيرفرات الديناميكية هنا -->
</ul></div>
```
The page exposes only `rocket_beacon_data` with `"ajax_url":"https://shahid4u.top/wp-admin/admin-ajax.php","nonce":"7c69f276a0"`. Every `admin-ajax.php` POST (any action, including `get_servers`/`get_player`) returns a **745-byte Cloudflare interstitial**:
```html
<!DOCTYPE html><html><head><title>Checking your browser&hellip;</title>…
```
So the documented `const servers=[…]` + `/watch/resolve` flow is gone, and the replacement needs a real browser. Marked UNVERIFIED.

---

## 3. What changed since 2026-12-03

| # | Item | 2026-12-03 report | Today (2026-12-10) |
|---|---|---|---|
| 1 | Cinemana domains | cinamana.online + aliases | unchanged; all → `cinamana.online/main/`; Typesense search identical, 48/page, typo-tolerant |
| 2 | Akwam mirror | `akwam.us` usable | `akwam.us` → **ad tracker**; only `akwam.ss` |
| 3 | Akwam search quality | implied usable | **newest-first, not relevance**; sitemap title index found (new) |
| 4 | Akwam stream scheme | `https://` fails TLS | **`https://` works** (206) |
| 5 | AlooyTV search | `GET /search?q=` | same endpoint; **the app's `?s=` is ignored** (returns homepage) |
| 6 | AlooyTV CDN | `vid8.2026-ss.xyz/<Show>/<NN>.mp4` | `vidN.zvde-dsn-01.xyz/…/<NN>.jpg` — **MP4 bytes with a `.jpg` extension and `image/jpeg`**; decoy intact |
| 7 | Wecima domain | `wecima.sbs` | **dead (522)** → **`wecima.energy`** |
| 8 | Wecima search | `/ajax/search-api.php?q=` JSON array | **404**; now `admin-ajax action=wecima_live_search` + `nonce`, cap 8 |
| 9 | Wecima result fields | `url,text,poster,type` | `id,title,url,image,year,quality,type` (**year now present**) |
| 10 | Wecima stream | `mycima-my.com/?edn_player=` → `ednlink.cddn.space` | `akhbarworld.online/?my_player=` (522 today) |
| 11 | Mycima domains | `.house`, `.living`, `.tours` | `.house`→`mycima.fly` 403; live = **`mycima.directory`** |
| 12 | Mycima search | `window.MycimaLiveSearch` + `Ajaxt/Searching.php` | **gone**; `POST /filtering/ keywords=` (GET is CF-blocked) |
| 13 | Mycima coverage | "0 results for باب الحارة" | **24 results** |
| 14 | Mycima stream | `ednlink.cddn.space/…mp4` | `govid.live/play/=…` obfuscated shell → `mycima.red` |
| 15 | FaselHD domain | `web12318x.faselhdx.life` | **`web121012x.faselhdx.life`** |
| 16 | FaselHD series hop | `/seasons/…` → `/series/<name>-الموسم-الأول` → episodes | `/seasons/…` links `/episodes/…` **directly** |
| 17 | FaselHD rate limit | "no rate limiting observed" | **429 after ~8 rapid calls** |
| 18 | Lodynet servers | inline `const PostData={ServersWatch:[{…Embed:<base64>}]}` | **`ServersWatch: []`** — loaded dynamically; `RequestReact.php`/`TokenPlus1`/`TokenVidlo` |
| 19 | Shahid4u domain | `shahied-4u.net` / `shahed4u.im` | **both 522**; live = **`shahid4u.top`** |
| 20 | Shahid4u search | `GET /search?s=` 200 | **404**; `/?s=` → 302 → `/search/<q>/` |
| 21 | Shahid4u URL shape | `/film/<slug>`, `/watch/<slug>`, `/watch/resolve` | per-episode `/مشاهدة-…-حلقة-N/`; servers via admin-ajax **behind a CF JS interstitial** |
| 22 | TMDB/IMDb ids | none | still none everywhere (Shahid4u has TMDB-*named* spam pages but no id) |

---

## 4. Best verified technique per provider (and whether the app is wrong)

| Provider | Best verified technique | App's current technique | Verdict |
|---|---|---|---|
| Cinemana | `POST admin-ajax action=typesense_search&q=&page=` (48/pg, typo-tolerant) | same | **Correct.** Add: never inject season/English-transliteration tokens; read `season-trigger` labels from any episode page. |
| Akwam | **`GET /sitemap/series-0.xml` + `movies-0/1.xml`** (`<loc>`+`<image:title>`), cached daily; fall back to `/search?q=&section=&year=` | `GET /search?q=` | **Suboptimal.** The search is id-desc, not relevance — "Breaking Bad" misses Breaking Bad on page 1. Sitemap gives an exact, complete, paginated-free index. |
| AlooyTV | `GET /search?q=` (form action) | `GET /?s=` | **WRONG.** `?s=` is ignored (byte-identical homepage). Change to `/search?q=`. |
| Wecima | scrape nonce → `POST admin-ajax action=wecima_live_search` (8 items, year included); bare title only | `GET /ajax/search-api.php?q=` | **WRONG (404).** Also change domain to `wecima.energy`. |
| Mycima | `POST /filtering/ keywords=` (GET is CF-403) | `GET /` → `window.MycimaLiveSearch` → POST | **WRONG (variable gone).** Change domain to `mycima.directory` and use the POST form. |
| FaselHD | `POST admin-ajax action=dtc_live&trsearch=`, then `/seasons/<slug>` → `/episodes/<slug>` | same | **Correct**, but throttle for 429 and change domain to `web121012x`. |
| Lodynet | `GET /?s=` → `/search/<q>/` for the list, `wp-json/wp/v2/posts?search=` as raw feed; `RequestSearch.php` only as an autocomplete | `RequestSearch.php?value=` JSON | **Weak/wrong as a primary search.** It returns unrelated fuzzy rows and `[]` for الهيبة/الحفرة/Oppenheimer. |
| Shahid4u | `GET /?s=` → 302 `/search/<q>/` (+ `/page/N`) | `GET /search?s=` | **WRONG (404).** Change domain to `shahid4u.top`; per-episode posts, not `/film/`+`/watch/`. |

---

## 5. Full search → stream paths verified today (3 providers)

1. **Cinemana** — `typesense_search q=Oppenheimer` → `/watch=1953848/` → `Server.php post_id=1953848` → `masterUrl=…scdns.io/…/master.m3u8` → **HTTP 200, `application/vnd.apple.mpegurl`**, absolute variant URLs, IP+time bound.
2. **Akwam** — `sitemap series-0.xml` → `/series/3911/the-last-of-us-الموسم-الاول` → `/episode/73925/…/الحلقة-9` → `/watch/135767/…` → JSON-LD `contentUrl` → `s302d2.dl365s.com/download/…/The.Last.Of.Us.S01.E09.1080p.WEB-DL.AKWAM.mp4` → **HTTP 206**, `application/octet-stream`, 902 237 240 B.
3. **AlooyTV** — `/search?q=باب الحارة` → `/watch/ijv9nk6ztkey.html` → `…?key=6b032de997c5` → `vid6.zvde-dsn-01.xyz/…/01.jpg` → **HTTP 206**, `image/jpeg` header but `ftypisom` MP4 payload, 449 961 274 B; without `Referer` → **302 archive.org decoy**.

Not completed today: Wecima (`akhbarworld.online` 522), Mycima (`govid.live` JS shell), FaselHD (JW config obfuscated — same as documented, needs webview), Lodynet (`ServersWatch` now empty), Shahid4u (`admin-ajax` behind a CF JS interstitial).

---

## 6. Answers to the cross-cutting questions

- **Latin vs Arabic vs partial:** Every provider accepts both scripts except AlooyTV/Wecima/FaselHD/Lodynet where a title only exists in one script (AlooyTV/one-piece ok, Wecima transliteration ok, Akwam transliteration ok, **Cinemana transliteration fails**, Lodynet fuzzy). Partial titles work on Cinemana (typo-tolerant), Akwam (token OR), Mycima, Shahid4u; Wecima needs the **bare** title (multi-word phrases → 0).
- **Result shape:** Cinemana / Wecima / Mycima / Lodynet / Shahid4u = **per-episode**. Akwam = **season** post. FaselHD = **season-collection** (`/seasons/<slug>`) + movie/anime pages. AlooyTV = **series page with inline episodes**. The app's matcher must therefore handle "one result = one episode" as the default, not the exception.
- **Pagination:** Cinemana 48/page (`page=`); Akwam 24/page (`&page=`); Shahid4u 8/page (`/page/N`); **Mycima capped 24, no paging**; **Wecima capped 8 (ajax) / 36 (`?s=` HTML), no paging (404)**; **AlooyTV ≤2, none**; **FaselHD ~12, none**; Lodynet `/search/<q>/page/N` only.
- **Year / season / episode in the query:** only **Akwam `year=` + `section=`** is trustworthy. Cinemana and Wecima degrade or zero out on extra tokens (`الهيبة الموسم الرابع` → 3 wrong rows / 0 rows). Never encode season or episode in the query — encode it in the slug/label matcher.
- **TMDB/IMDb:** **none** on any provider. Nearest signals: Akwam `سنة : 2023`, Wecima JSON `"year"`, AlooyTV title `بتوقيت ٢٠٢٨`, Shahid4u `image.tmdb.org` posters in spam pages (no id), Cinemana/most titles embed the year in the title string.

---

## 7. Explicit list of what could NOT be verified

1. **Wecima stream** — `akhbarworld.online/?my_player=…` returns 522 for both servers; the old `ednlink.cddn.space` path is gone. No stream URL obtained.
2. **Mycima stream** — `govid.live/play/=…` is a JS sandbox/redirect shell; the `=` payload is not (reversed) base64 of a URL. Needs a real browser or a redirect-cycle trace.
3. **FaselHD stream URL** — `/video_player?player_token=` still serves an obfuscated JW 8.33.2 config; the m3u8 cannot be extracted with curl. (Same as the 2026-12-03 report; only the fact that it is still obfuscated is VERIFIED.)
4. **Lodynet stream** — `ServersWatch` is now `[]`; the population endpoint (`RequestServersDownload.php` / `TokenPlus1` / `TokenVidlo`) was located but not driven to a playable URL.
5. **Shahid4u stream** — server list is JS-populated and `admin-ajax.php` is behind a 745-byte Cloudflare "Checking your browser" interstitial for every action; no stream obtained.
6. **Shahid4u on the "official" domain** — `shhed4u.net` is 522 from here; `shahid4u.top` was used as the live stand-in. Whether `shhed4u.net` is the canonical origin or a dead mirror could not be settled.
7. **FaselHD "باب الحارة"/"الهيبة"** — both returned a 32-byte empty body (after 429 cooldowns), interpreted as "not carried"; I did not exhaust FaselHD's Arabic-series catalogue to prove absence.
8. **Mycima `page`/`paged` beyond 24** — no parameter I tried advanced the list; whether a deeper endpoint exists is unproven.
9. **Akwam full sitemap crawl** — I matched against `series-0.xml` + `movies-0/1.xml`; the `episodes-*.xml` (11 files) and `videos-*.xml` indexes were listed but not downloaded/fingerprinted.
10. **TMDB/IMDb ids** — checked on one title page per provider (movie or episode) plus Shahid4u's TMDB-named posts; a page-type-specific id elsewhere cannot be ruled out.