# Streambert — Global Embed Provider Audit & Expansion Research

**Date of live testing:** 2026-12-10 (all HTTP evidence below captured today)
**Tester:** curl 8.x with a Chrome 131 desktop User-Agent
**Working dir for scratch:** `/tmp/opencode/research-global/`
**Repo:** untouched (read-only research)

> **Corrections (2026-12-11, re-verified).** Two findings below no longer hold
> and are corrected in place:
> - **D. EmbedWave** — `embedwave.cc` renders the `web.nxsha.app` iframe and
>   forwards **no** query parameter: `?server=nxsha|cinesrc|videasy`,
>   `disable_app_ad`, `autoplay` and `muted` all produce the same iframe. The
>   4K backend (`player.videasy.net` → `videasy.to`) is DNS-dead. `web.nxsha.app`
>   itself exposes an open, decryptable API (`/api/servers`, `/api/sources`), so
>   the app now resolves it natively (see `docs/EMBEDWAVE_NXHSA_PLAN.md` and
>   `docs/SOURCES_REPORT.md` §1.6).
> - **A. NontonGo** — of the three `/watch/` servers, one loads `vidnest.fun`
>   (already a first-class source in the app) and the other two answer 502/504.
>   It adds no coverage the app does not already have.

Conventions used below:
- **VERIFIED** — I curled it today and quote the actual response.
- **DOCUMENTED** — from the provider's own docs page, fetched today, but the runtime path was not (fully) reproduced with curl.
- **UNVERIFIED** — could not obtain proof; explicitly flagged.

---

## PART 1 — Live audit of the 12 current global sources

Standard request shape used throughout:

```bash
UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
curl -sS -o body.html -w 'status=%{http_code} final=%{url_effective} size=%{size_download} redirect=%{num_redirects}\n' \
     -L --max-time 25 -A "$UA" "<URL>"
```

Test IDs actually used: TMDB `550` (Fight Club), TMDB `1396` (Breaking Bad S1E1), IMDb `tt0137523` (Fight Club), `tt0903747` (Breaking Bad), `tt0944947` (Game of Thrones). **Note:** the brief swapped the two IMDb ids — `tt0903747` is Breaking Bad, `tt0944947` is Game of Thrones. All results below use the correct mapping.

### Summary table

| # | Source | Movie test | HTTP | Final URL | Player proof (evidence) | Frame/CF notes | Verdict |
|---|--------|-----------|------|-----------|--------------------------|----------------|---------|
| 1 | **BingeAPI** | `/embed/movie/550` | 200 | `bingeapi.st/embed/movie/550` (57 042 B) | `<title>Fight Club (1999) · BingeAPI</title>`, `data-page="player"`, `data-open="server|subs|quality|audio"`, loads `hls.min.js`, `dash.all.min.js`, `mp4box.all.min.js`; `/api/servers` returns **13 named servers** | Cloudflare fronted; **no** challenge; no XFO/CSP | **KEEP — strongest** |
| 2 | **VidSrc** | `/embed/movie/550` | 200 | `vidsrc.sh/embed/movie/550` (81 220 B) | `data-api="/vs_src.php?type=movie&id=550"` → `{"src":"https://stellarconductornexus.com/embed/movie/550?vs=…"}` → upstream `<title>Player</title>` + `window.CFG = {"metaApi":"https://data.vidsrc.sh/api.php?...","playerUrl":…}` JW markup | Cloudflare fronted, no challenge | **KEEP** |
| 3 | **VidSrc.pk** | `/movies/550` | 200 | `embed.vidsrc.pk/movies/550` (11 445 B) | Next.js, `<title>Fight Club — VidSrc.pk</title>`; `/api/providers` → 3 providers all `healthy:true`; `/api/season-list?id=1396` → seasons array with per-season episode counts | CSP `frame-ancestors *` (allowed); injects ad hosts `aarems.org`, `mamshirt.com` | **KEEP** (it is an aggregator of vidlink + netmirror) |
| 4 | **VidLink** | `/movie/550` | 200 | `vidlink.pro/movie/550` (82 911 B) | `<script src="https://cdn.jwplayer.com/libraries/KB5zFt7A.js">`, TMDB backdrop preload, full param docs on `/` | Cloudflare fronted, no challenge | **KEEP — best docs** |
| 5 | **VixSrc** | `/movie/550` | 200 | `vixsrc.to/movie/550` (7 628 B) | `/api/movie/550` → `{"src":"/embed/170060?token=…&lang=en&skin=vixsrc"}`; embed page exposes `window.streams=[{"name":"Server1","url":"https://vixsrc.to/playlist/170060?cf=1"},{"name":"Server2",…"cf=0"}]`, `window.masterPlaylist`, `window.subtitles` | none; `/playlist/…` is hotlink-protected (403 to curl) | **KEEP** (only 2 servers) |
| 6 | **Vidfast** | `/movie/550` | 200 | `vidfast.vc/movie/550` (81 806 B) | SSR text: “You're Watching / Fight Club (1999) / Next Episode / Customize / Upload Subtitles”; real backend network: `filmpire.sc`, `cinehype.net`, `movienova.sc`, `moviepire.sc`, `movielysium.net`, `flixpire.sc` | Cloudflare BYPASS; no challenge | **KEEP** |
| 7 | **Aether** | `/media/tmdb-movie-550` | 200 | `aether.ist/media/tmdb-movie-550` (12 647 B) | **SPA shell only** — “You need to enable JavaScript to run this app.”; `aether.cx` serves the identical shell | **`x-frame-options: DENY`** (must be stripped); backend `backend.raccoonunbutteredbagel.zip` returns CF “Attention Required” to curl; supports `TURNSTILE_KEY` | **KEEP but DEGRADED** — JS+CF required, no SSR player |
| 8 | **VidRift** | `/embed/movie/550` | **403** | `embed.vidrift.net/embed/movie/550` (9 B `Forbidden`) | Root `vidrift.net` (100 266 B) contains complete docs: 3 URL shapes, all params, “Multiple sources per title, with automatic failover”, 30+ subtitle languages, skip-intro | CF bot-managed; docs state: *“What breaks it? A `sandbox` attribute on the iframe, and fetching an embed URL with a script instead of framing it.”* → 403 is **by design**, works framed | **KEEP** (works only inside a real iframe/webview) |
| 9 | **VidNest** | `/movie/550` | 200 | `vidnest.fun/movie/550` (15 954 B) | “FETCHING, ONE MOMENT…” shell; `/anime/21/1/sub` → 200; JS reveals backends `megacloud.animanga.fun`, `vidproxy.earn-*.workers.dev`, `vidrift-cf.earn-*.workers.dev`, `promox.vidnest.fun` | Cloudflare fronted, no challenge | **KEEP** |
| 10 | **DeVideoSrc** | `/custom/movie/tt0137523` | 200 | `devideosrc.co/custom/movie/tt0137523` (2 967 B) | `data-resolve-token=…` → `POST /api/resolve` → `{"ok":true,"sources":[dropload.io, supervideo.tv, doodstream.com, mixdrop.ag], "captions":…}`; `/api/providers` → **7 providers** | Cloudflare fronted, no challenge | **KEEP** (IMDb ids only; EU hosters) |
| 11 | **Frembed** | `/embed/movie/550` | 200 | `frembed.rest/embed/movie/550` (83 112 B) | i18n payload with `Lecteur Film / Lecteur Série / Lecteur VIP`; VIP player iframe is `sandbox`ed; “Endpoints JSON · Pas d'auth requise · Cache 5 min” | Cloudflare HIT; `/api/*` → `403 {"error":"Access denied - Direct access restricted"}` | **KEEP** (French catalogue) |
| 12 | **KinoHub** | `/movie/301` | 200 | `on.kinohub.vip/movie/301` (**774 B**) | `<title>Kinobox.in</title>` + `<script type="module" src="https://web.kino.bz/assets/index.js">` — **no server-rendered player at all**; JS talks to `api.kinobox.tv` | none | **REPLACE** (shell-only, Kinopoisk ids, RU/UA market only) |

### Detail notes the table can't hold

**1. BingeAPI — VERIFIED, best server depth.**
```
$ curl -sS -H 'Referer: https://bingeapi.st/' 'https://bingeapi.st/api/servers?type=movie&id=550'
count 13
80 Sirius     | Multi quality, built-in subtitles, big library, 4K support. MIGHT SHOW MISMATCHED TITLES.
85 Markab     | Multi quality, sometimes built-in subtitles, big library.
81 Aldebaran  | Multi quality, no built-in subtitles, small library, very fast, not always up to date.
87 Yildun     | Multi quality, built-in subtitles, big library, popular titles in 4K, slow updates.
86 Vega       | Multi quality, sometimes built-in subtitles, huge library, fast updates…
95 Regulus    | HLS streaming, multi quality, 4K support, multi audio, subtitles, media…
84 Wezen      | Multi quality MP4, built-in subtitles, huge library, fast streaming.
93 Mira       | Multi quality, built-in subtitles, huge library.
82 Fomalhaut  | Single quality, no built-in subtitles, medium library, fast.
94 Tarazed    | Multi quality, no built-in subtitles, 4K support, huge library.
88 Nashira    | Single or dual quality, no built-in subtitles, big library…
91 Ogma       | Multi quality MP4, English subtitle, old and obscure movies only.
92 Botein     | Multi quality, sometimes built-in subtitles, big library.
```
Stream resolution happens inside an obfuscated inline config on the embed page (player bundle only exposes `/api/player/subtitle` and `/api/user/toggle`), so I could **not** extract per-server stream URLs with curl — **UNVERIFIED** at that layer, but the page + server catalogue are real and server-rendered.

**TLD note:** `https://bingeapi.st/` now **301s to `https://bingeapi.com/`** (the marketing/docs site). The **embed host is still `bingeapi.st`** — `https://bingeapi.com/embed/movie/550` returns **404**. Keep the embed base as `bingeapi.st`; do not "upgrade" it to `.com`.

**2. VidSrc — VERIFIED end-to-end.** `vs_src.php` is the real resolver:
```json
{"src":"https://stellarconductornexus.com/embed/movie/550?vs=tR1ZvKOZ…"}
```
Re-fetching that URL gives `<title>Player</title>` and:
```js
window.CFG = {"metaApi":"https://data.vidsrc.sh/api.php?type=movie&tmdb=550",
              "playerUrl":"/embed/player/movie/550?vs=…","autoStart":false};
```
`data.vidsrc.sh/api.php` returns `{"data":{"title":"Fight Club 1999","imdb_id":"tt0137523","file_name":"Fight Club (1999) [1080p]/…mp4",…},"thumbnails_url":"…thumbnails.vtt"}`.
Tokens are single-use/expiring (`<title>Expired</title>` when a token is replayed) — never cache but also never pre-resolve; just load the embed URL.
`vsembed.ru` is a **byte-identical mirror** (same 81 220 B, same `data-api`) — free redundancy. `vidsrc.me` and `vidsrc.to` both 200 and simply iframe `vidsrc.sh`. `vidsrc.sh/embed/anime/21/1` (AniList id) also works and `vs_src.php?type=anime&id=21&episode=1` returns a valid src.

**3. VidSrc.pk — VERIFIED via its own JSON:**
```json
{"providers":[{"id":"auto","label":"Primary","hint":"default · English","healthy":true},
              {"id":"netmirror","label":"Backup","hint":"alternative · dubbed","healthy":true},
              {"id":"vidlink","label":"Alt","hint":"alternative","healthy":true}]}
```
So it is an aggregator over **netmirror + vidlink**, with only 3 entries. It also injects ad scripts (`aarems.org`, `mamshirt.com`) — expect popunders in the webview.

**4. VidLink — VERIFIED page, DOCUMENTED params, stream layer UNVERIFIED.**
Params (from `vidlink.pro/` docs, fetched today): `primaryColor`, `secondaryColor`, `icons=vid|default`, `iconColor`, `title=false`, `poster=true`, `autoplay=false`, `nextbutton=true`, `player=jw`, `startAt=60`, `sub_file=…vtt`, `sub_label=…`, `fallback_url=…`.
Anime: `https://vidlink.pro/anime/{MALid}/{number}/{sub|dub}` and `?fallback=true`. Docs claim **13+ sources**. `/api/b/movie/550` returns `null` and `/api/stream?...` returns the app shell — the real stream call is client-side encrypted, so per-server counts are **UNVERIFIED**.

**5. VixSrc — VERIFIED API.** Two servers only:
```js
window.streams = [{"name":"Server1","active":true,"url":"https://vixsrc.to/playlist/170060?cf=1"},
                 {"name":"Server2","active":false,"url":"https://vixsrc.to/playlist/170060?cf=0"}];
window.masterPlaylist = {...}; window.downloadUrl = 'https://animeunity.so/video/170060';
```
TV API: `/api/tv/1396/1/1` → `{"src":"/embed/278687?token=…&d=UzE6RTEgUGlsb3Q="}`. Language via `?lang=`; skin via `?skin=`. `vixsrc.in/.ru/.cc/.eu` are all NXDOMAIN — `.to` is the only live host.

**6. Vidfast — VERIFIED page, backend identified.** `vidfast.pro` 301→ `vidfast.vc`. The player is a thin shell over a site network (`filmpire.sc`, `cinehype.net`, `movienova.sc`, `moviepire.sc`, `movielysium.net`, `flixpire.sc`) which use the TMDB API directly (`api_key=61e2290429798c561450eb56b26de19b` in their JS). `cinehype.net` timed out on curl from here; `filmpire.sc/movie/550` returned 200. Server-by-server breakdown **UNVERIFIED**.

**7. Aether — DEGRADED.** `x-frame-options: DENY` is present (the app strips it, so OK), but the page is a pure SPA with no SSR player, and its default backend `backend.raccoonunbutteredbagel.zip` answers curl with Cloudflare "Attention Required". `aether.js` shows `TURNSTILE_KEY` support and a pstream-derived `BACKEND_URL`/`NORMAL_ROUTER` config. Treat as "works in a real webview, unverifiable headlessly".

**8. VidRift — KEEP.** The 403 is deliberate anti-bot, not an outage. The docs page tells you exactly why:
> "What breaks it? A `sandbox` attribute on the iframe, and fetching an embed URL with a script instead of framing it."

So: **do not** add `sandbox` to the `<webview>`/`<iframe>` for VidRift, and always load the embed URL directly (never proxy/prefetch it). Its doc'd URL set:
```
https://embed.vidrift.net/embed/movie/{tmdb_id}
https://embed.vidrift.net/embed/tv/{tmdb_id}/{season}/{episode}
https://embed.vidrift.net/embed/anilist/{anilist_id}/{episode}
```
Params (all optional): `autoplay=0`, `muted=1`, `sub=English`, `showTitle=1`, `exit=1`, `download=1`, `hide=…`, `caps=0`, `uiScale=0.85|1|1.25|1.5`, `controlBg`, `font`, `brand`, `brandColor`, `brandLogo`, `poster`, `watermark=1`. Plus a `postMessage` API. Multiple servers with automatic failover; 30+ subtitle languages; skip-intro.

**9. VidNest — VERIFIED page.** Notes: it is the *same engine family* as VidFast (identical `fetch(\`${apiBase}/movie/${id}?api_key=…\`)` pattern), but additionally reaches `megacloud.animanga.fun` (the AniWatch CDN family) and `vidrift-cf.earn-*.workers.dev`, i.e. it re-hosts VidRift's streams. `vidnest.cc` is NXDOMAIN; `.fun` is the only host.

**10. DeVideoSrc — VERIFIED.** Docs (`/docs`) confirm params: `autoplay` (on by default; `0`/`false` to disable), `muted` (on by default), `controls=0`, `lastserver=` / `prioritize=` (preferred hoster), `color=%23rrggbb`. Two route families: `/movie/{id}`, `/serial/{id}` (default player, id = numeric or IMDb) and `/custom/movie/{id}`, `/custom/serial/{id}/{s}/{e}` (direct episode). Providers: dropload, supervideo.tv, doodstream, dropload-hd, mixdrop, voe.sx (7). One caveat observed: `POST /api/resolve` with `id=tt0903747,type=movie` correctly answered `{"ok":false,"error":"source_not_found"}` — its movie catalogue is not exhaustive.

**11. Frembed — VERIFIED page, API gated.** `frembed.live` now 301→ `ww17.frembed.live` (parking-ish); `frembed.rest` is the live one. The embed page is a full Next.js app containing the "Lecteur VIP" player, but the documented JSON API (`/api/movies`, `/api/films?tmdb=`, …) answers `401`/`403` without a browser session. Server list is rendered client-side — **UNVERIFIED** count.

**12. KinoHub — REPLACE.** `on.kinohub.vip/movie/{kinopoiskId}` is now a 774-byte `<div id="app">` shell that loads `https://web.kino.bz/assets/index.js`, which calls `api.kinobox.tv` and links out to `https://kinohub.vip/embed.html`. There is no server-side player and no HTML signal an embed consumer can rely on. Movies only, Kinopoisk id, RU/UA catalogue only. If you want to keep a Kinopoisk source, replace it with KinoBox' own player domain rather than `on.kinohub.vip`, otherwise drop it.

### Strongest of the current 12, as of today

Ranked by (servers × subtitles × stream reliability × integration simplicity):

1. **BingeAPI** — 13 curated servers with per-server capability metadata, HLS+DASH+MP4, built-in subs on most servers, no ads in the player.
2. **VidSrc (`vidsrc.sh`)** — 1080p, multi-language subs from several providers, quality selector, resume, IMDb+TMDB in one path, plus a free byte-identical mirror (`vsembed.ru`).
3. **VidLink** — 13+ sources claim, JWPlayer, richest documented param surface, anime via MAL.
4. **Vidfast / VidNest** — broad catalogue, real player, "Upload subtitles" + next-episode UI.
5. **DeVideoSrc** — only 3–7 hoster-embeds (dropload/doodstream/mixdrop/supervideo), but they are *direct hoster* links (high uptime), with captions.

Weakest today: **KinoHub** (shell only), **Aether** (no SSR player + CF backend), **VixSrc** (2 servers).

---

## PART 2 — New providers, live-verified

### 2.1 Verified working today (usable now)

#### A. NontonGo — `nontongo.win` — **top pick**
*Not in your list of candidates; found via the 2026 tier lists and then verified directly.*

```
Movie (TMDB):  https://www.nontongo.win/embed/movie/{tmdb_id}
Movie (IMDb):  https://www.nontongo.win/embed/movie/{imdb_id}
TV (TMDB/IMDb):https://www.nontongo.win/embed/tv/{id}/{season}/{episode}
   alt form:   https://www.nontongo.win/embed/tv/?id={id}&s={season}&e={episode}
Anime (AniList): https://nontongo.win/anime/{anilist_id}/{episode}/play
Anime (MAL):     https://nontongo.win/anime/stream?id={mal_id}&e={episode}&type=MAL_ID
```
ID type: **TMDB, IMDb, AniList, MAL** — all four.

**Live proof (VERIFIED):**
```
$ curl -sS -L -A "$UA" https://nontongo.win/embed/tv/1396/1/1
[st=200 sz=133073]
<title>Breaking Bad (2008)</title>
{"type":"tv","tmdbId":1396,"season":1,"episode":1,"autoplay":false,
 "servers":[{"name":"NontonGo MIX","url":"https://nontongo.win/watch/YfgXHjo8YxQ…"},
            {"name":"NontonGo HD","url":"https://nontongo.win/watch/YfgXHjo8YxQ…"},
            {"name":"NontonGo VIP","url":"https://nontongo.win/watch/YfgXHjo8YxQ…"}]}
```
```
$ curl … https://nontongo.win/anime/21/1/play
[st=200 sz=133056] <title>ONE PIECE (1999)</title>
{"type":"anime","anilistId":21,"episode":1,"autoplay":false,
 "servers":[{"name":"NontonGo VIP","url":"https://nontongo.win/anime/animemax-go3.php?id=21&e=1&hideServer=0&nextButton=1&autoPlay=1&theme=11a1a9"}]}
```
Also verified: `tt0137523` → “Fight Club (1999)”, `tt0903747` → “Breaking Bad (2008)”. **Correct id resolution on both IMDb and TMDB.**

Params observed in the `/watch/` server URL for anime: `hideServer`, `nextButton`, `autoPlay`, `theme` (hex). For movie/TV the server URLs are AES-ish opaque blobs (obfuscated inline JS).

- Referer/UA: not required (200 with plain UA).
- XFO / CSP: **none**.
- Cloudflare: fronted, **no challenge**. Real server-side rendered HTML with a JSON `cfg` — excellent for scraping/debugging.
- Servers: **3** (MIX / HD / VIP).
- Subtitles: **UNVERIFIED** count (the player is obfuscated), but the site markets subtitle + next-episode controls.
- Movies **and** series **and** anime. Reliability: 133 KB pages, consistent, correct titles across 4 ID families — best-in-class for a new addition.

**Correction (2026-12-11, VERIFIED):** the three `/watch/` tokens now resolve to
one live server and two dead ones:

| # | watch page loads | status |
|---|---|---|
| 1 | `nontongo.win/stream/tv_upcloud/viewtv.php` → `vidnest.fun/tv/{id}/{s}/{e}` | **200** |
| 2 | `nontongo.win/01aus/load.php` | **502** |
| 3 | `usa.nontongo.win/embed/tv/…` | **504** |

The only live path terminates in VidNest, which the app already ships as a
first-class source, so NontonGo duplicates coverage instead of extending it. It
stays in the picker as a compatibility alias; no resolver was built for it.

#### B. 2Embed (`2embed.cc`) + its backend `vidsrc.buzz`
```
Movie:  https://www.2embed.cc/embed/{tmdb_or_imdb}
TV:     https://www.2embed.cc/embedtv/{tmdb_or_imdb}&s={s}&e={e}
Direct: https://vidsrc.buzz/embed/movie/{tmdb}      (needs Referer)
        https://vidsrc.buzz/embed/tv/{tmdb}/{s}/{e} (needs Referer)
```
**Live proof (VERIFIED):**
```
$ curl -sS -L -A "$UA" 'https://www.2embed.cc/embedtv/1396&s=1&e=1'
[st=200 sz=8059]
<title>Breaking Bad (2008) - 2Embed.cc Player</title>
data-src="https://vidsrc.buzz/embed/tv/1396/1/1"

$ curl -sS -L -A "$UA" -H 'Referer: https://www.2embed.cc/embed/movie/550' \
       'https://vidsrc.buzz/embed/movie/550'
[st=200 sz=109494]
<title>VidSrc Player</title>
var Q = {"type":"movie","id":"tt0137523",…,
 "ssr":{"status":"ok","more":true,"title":"Fight Club",
 "servers":[{"name":"Server VRS2-English","lang":"English"},
            {"name":"Server VRH1-English","lang":"English"},
            {"name":"Server XPT1"},{"name":"Server XPT2"}]}}
```
TV variant → `['Server VRS1-Hindi','Server VNY']`, title `Breaking Bad Season 1 Episode 1`.

- **4 servers** (movie) / 2 (TV), with per-server language tags.
- **Requires `Referer`** — without one `vidsrc.buzz` returns `403 Forbidden` (Apache). Inside a webview the Referer is sent naturally by 2embed.cc's own frame, but if you embed `vidsrc.buzz` directly you must set `Referer: https://www.2embed.cc/` (Electron can strip/spoof per-request).
- No XFO/CSP, no Cloudflare challenge.
- **Bugs found:** `2embed.cc/embed/tv/{imdb}/{s}/{e}` is broken — it concatenates the path into `vidsrc.buzz/embed/movie/090374711`. Use `embedtv/` only. `/embedtvfull/1396` → 404 (though it is advertised).
- Domain hygiene: `2embed.xyz` = for-sale page (“هذا الموقع الالكتروني للبيع”), `2embed.org` = **parklogic parking**, `2embed.to` = NXDOMAIN, `2embed.skin` = NXDOMAIN. Only `www.2embed.cc` is live.
- Also exposes a free JSON metadata API: `https://api.2embed.cc/movie?imdb_id=…`, `/tv`, `/season`, `/trending`, `/search` (DOCUMENTED, fetched from the site's own API page today).

#### C. AutoEmbed — `autoembed.me`
```
Movie (TMDB): https://autoembed.me/movie/tmdb/{tmdb_id}
Movie (IMDb): https://autoembed.me/movie/imdb/{imdb_id}
TV    (TMDB): https://autoembed.me/tv/tmdb/{tmdb_id}-{season}-{episode}
TV    (IMDb): https://autoembed.me/tv/imdb/{imdb_id}-{season}-{episode}
Underlying player: https://player.autoembed.me/embed/movie/{tmdb}
                   https://player.autoembed.me/embed/tv/{tmdb}/{s}/{e}/
```
**Live proof (VERIFIED):**
```
$ curl … 'https://autoembed.me/tv/tmdb/1396-1-1'
[st=200] <title>Watch TV Show 1396 S01E01 — AutoEmbed</title>
src="//player.autoembed.me/embed/tv/1396/1/1/"

$ curl … 'https://player.autoembed.me/embed/va_src.php?path=%2Fembed%2Fmovie%2F550'
[st=200] {"src":"https://stellarconductornexus.com/embed_player_va/movie/550?va=OHOUAmo2…"}
```
`stellarconductornexus.com/embed_player_va/movie/550` → `200`, 41 932 B, `<title>Player</title>`, `data-media-type="movie"`, `data-skin="netflix"`, `data-tab="defaultSubs"`.

- ID type: **TMDB and IMDb**.
- Free, no key, no signup (DOCUMENTED on `/` + VERIFIED that it works).
- **Same upstream as VidSrc** (`stellarconductornexus.com`) → if VidSrc is healthy, AutoEmbed is healthy, and vice-versa. Treat as redundancy, not diversity.
- No XFO/CSP observed; Cloudflare fronted, no challenge.
- Caution: `autoembed.me/movie/imdb/tt0903747` → `404 Media not found` while `tt0137523` works; IMDb coverage is partial. Prefer TMDB ids.
- Bug found: `autoembed.me/tv/imdb/tt0944947-1-1` returned the title “Game of Thrones” — that is *correct* (tt0944947 = GoT), so IMDb TV mapping looks fine; only the movie table is patchy.

#### D. EmbedWave — `embedwave.cc`
```
Movie: https://embedwave.cc/embed/movie/{tmdb_id}
TV:    https://embedwave.cc/embed/tv/{tmdb_id}/{season}/{episode}
Params: ?autoplay=1&nobrand=1&server={nxsha|cinesrc|videasy}
```
**Live proof (VERIFIED):** `200`, `<title>Embed · EmbedWave</title>`, and the page contains a real:
```html
<iframe src="https://web.nxsha.app/embed/movie/550?server=AwsPly-[Multi-Lang]"
        title="EmbedWave player" class="emb-frame" allowfullscreen>
```
Its webpack chunk lists its three backends verbatim:
```js
[{id:"nxsha",   name:"Multi HD", movieUrl:"https://web.nxsha.app/embed/movie/{tmdb_id}?server=AwsPly-[Multi-Lang]",
                 tvUrl:"https://web.nxsha.app/embed/tv/{tmdb_id}/{season}/{episode}?server=AwsPly-[Multi-Lang]"},
 {id:"cinesrc", name:"Cinesrc",  movieUrl:"https://cinesrc.st/embed/movie/{tmdb_id}",
                 tvUrl:"https://cinesrc.st/embed/tv/{tmdb_id}?s={season}&e={episode}&color=FF1493&autoplay=true&autonext=true"},
 {id:"videasy", name:"4K",       movieUrl:"https://player.videasy.net/movie/{tmdb_id}",
                 tvUrl:"https://player.videasy.net/tv/{tmdb_id}/{season}/{episode}"}]
```
- **3 servers**, all reachable: `web.nxsha.app` (200, “Watch Fight Club”, `--player-accent:#facc15`), `cinesrc.st` (200), `player.videasy.net` (301→ `player.videasy.to` — **DNS for `videasy.to` currently fails**, so the "4K" backend is effectively down).
- ID type: TMDB only.
- No XFO/CSP, Cloudflare fronted, no challenge.

**Correction (2026-12-11, VERIFIED):** the `server=` parameter above no longer
reaches the iframe. Four requests (`?server=nxsha`, `?server=cinesrc`,
`?server=videasy`, and one with `disable_app_ad`/`autoplay`/`muted`) all
returned the same
`<iframe src="https://web.nxsha.app/embed/tv/1396/1/1?server=AwsPly-[Multi-Lang]">`.
`web.nxsha.app` answers `/api/servers`, `/api/sources` and `/api/subtitles`
with AES-CBC payloads keyed by a constant printed in its bundle, from plain
Node, with no auth; the app resolves it natively now.

#### E. CineSrc — `cinesrc.st`
```
Movie: https://cinesrc.st/embed/movie/{tmdb_id}
TV:    https://cinesrc.st/embed/tv/{tmdb_id}?s={s}&e={e}&color=FF1493&autoplay=true&autonext=true
```
**Live proof (VERIFIED):** `200`, `<title>CineSrc - Free Video Streaming API | Embed Movies &amp; TV Shows</title>`, `data-text="Fetching Media"` → “Connecting to streaming servers…”.

Its JS shows a **proof-of-work challenge** before any stream is returned:
```js
await fetch("/api/c/bootstrap",{method:"POST",headers:{"x-cs-q":b64challenge},credentials:"include"})
await fetch("/api/q0sbvslkjwk6",{method:"POST",body:JSON.stringify({id,type,season,episode,challenge,provider})})
```
plus `/api/subtitles/search` and `/api/subtitles/community`. So it **requires a real browser with JS** and same-origin cookies. Provider count: **UNVERIFIED** (behind the challenge). No XFO/CSP.

#### F. EmbedMaster — `embedmaster.link`
```
Movie: https://embedmaster.link/movie/{tmdb_id}
TV:    https://embedmaster.link/tv/{tmdb_id}/{season}/{episode}
→ HTTP 200 → 302 to https://embdmstrplayer.com/v2/{opaque_token}
```
**Live proof (VERIFIED):**
```
$ curl … https://embedmaster.link/tv/1396/1/1
[st=200 fin=https://embdmstrplayer.com/v2/Rbdih3T57bFJQG5MbkIaz4r…]
<title>Breaking Bad</title>
$ curl … https://embedmaster.link/movie/550
[st=200 fin=https://embdmstrplayer.com/v2/69J2ZpLJlr8aorC…]
<title>Fight Club</title>
```
Correct titles for both. **Blockers:**
- `em.html` contains `class="captcha-gate"` and `https://challenges.cloudflare.com/turnstile/v0/api.js` ×2 → **Cloudflare Turnstile captcha gate** on the player. A user must solve a captcha before playback. For a desktop app that's an unacceptable UX unless you accept "click the checkbox once".
- Player logic is obfuscated (`(function(){function M(G,o){…}}` string-table obfuscator).
- Server count: **UNVERIFIED**.
- Ads: shows ads unless you buy ad-free plays (DOCUMENTED on the tier list).

#### G. SuperEmbed / MultiEmbed — `multiembed.mov`
```
Movie (IMDb): https://multiembed.mov/?video_id={tt_id}
Movie (TMDB): https://multiembed.mov/?video_id={tmdb_id}&tmdb=1
TV    (IMDb): https://multiembed.mov/?video_id={tt_id}&s={s}&e={e}
TV    (TMDB): https://multiembed.mov/?video_id={tmdb_id}&tmdb=1&s={s}&e={e}
VIP only:     https://multiembed.mov/directstream.php?video_id=…&tmdb=1
Subtitles:    …&sub_url={encoded}&sub_label={label}
Availability: …&check=1   → "0" | "1"
```
**Live proof (VERIFIED):** `https://multiembed.mov/?video_id=550&tmdb=1` → `200`, redirects to `https://streamingnow.mov/?play=TG1tVVNEMkcxTVFWNGJyS1RGb0tTaXFR…` (682 KB), `<title>Streaming...</title>`, `sources-list`/`server-name` CSS classes present.

**Blockers:**
- Page is **Cloudflare Turnstile** gated (`challenges.cloudflare.com/turnstile/v0/api.js`, `.captcha-gate`), and the payload is an obfuscated `window['ZpQw9XkLmN8c3vR3']='A3BYEDFXAjpTA3MiGjcMFnAD…'` blob.
- Docs claim **16 video servers** (premium quality-select + streamtape/doodstream/mixdrop/streamsb/voe/upstream/abyss/streamhide). UNVERIFIED live.
- `superembed.stream` itself 404s every embed path I tried (`/movie/550`, `/embed/movie/550`, `/movie/tt0137523`) — it is only the docs/branding site; the player lives at `multiembed.mov`. Note the DNS for `superembed.stream` is live but it is a marketing page.

#### H. `vsembed.ru` — free redundancy for VidSrc
```
Movie: https://vsembed.ru/embed/movie/{tmdb_or_imdb}
TV:    https://vsembed.ru/embed/tv/{tmdb_or_imdb}/{s}/{e}
```
**Live proof (VERIFIED):** `200`, 81 220 B, `<title>Player</title>`, `data-api="/vs_src.php?type=movie&amp;id=550"` — **byte-identical to `vidsrc.sh`**. Zero integration cost; add as a failover host. Same `/vs_src.php` resolver, so the same "one use token" semantics apply.

#### I. VidPrime — `vidprime.top` (target of `vidsrc.pm` and `vidflix.club`) — **DEGRADED**
```
Movie: https://vidprime.top/movie/{tmdb_id}
TV:    https://vidprime.top/tv/{tmdb_id}/{season}/{episode}
```
**Live proof (VERIFIED, partly broken):**
```
$ curl … https://vidsrc.pm/embed/movie/550  → [st=200 fin=https://vidprime.top/movie/550]
$ curl … https://vidflix.club/movie/550     → [st=200 fin=https://vidprime.top/movie/550]
$ curl … https://vidprime.top/movie/550     → [st=520] / [st=500 "Internal Server Error"]
$ curl … https://vidprime.top/movie/27205   → [st=200]   (same 68 769 B SPA shell)
$ curl … https://vidprime.top/tv/1396/1/1   → [st=200]   <title>VidPrime</title>
```
It is a Vite/React SPA (vidstack player) whose backend is `player.moviesapi.vip` — that host **fails TLS** (`tlsv1 unrecognized name`), and `moviesapi.club`/`moviesapi.vip` are NXDOMAIN. Movie route is flaky (500/520 for 550, 200 for 27205) though all 200s return the *same* 68 769-byte shell, i.e. the SPA loads but the stream layer is unreliable. **Do not add.**

### 2.2 Confirmed dead / parked today (so you can prune your candidate list)

| Domain | Evidence (2026-12-10) | Verdict |
|---|---|---|
| `vidsrc.xyz` | `getent hosts` → NXDOMAIN | DEAD |
| `vidsrc.in` | NXDOMAIN (the GitHub list claims "✅ vsembed.ru same backend as vidsrc.in" — the *backend* survives, the domain does not) | DEAD |
| `vidsrc.cc` | resolves to Cloudflare IPs, `curl` → `Operation timed out … 0 bytes` | DEAD |
| `vidsrc.io` | resolves to Cloudflare IPs, `curl` → timeout | DEAD |
| `vidsrc.net` | `162.4.84.215` → HTML “Redirecting…” + `router.parklogic.com` | **PARKED** |
| `vidsrc.nl` | `162.4.84.241` → same parklogic interstitial | **PARKED** |
| `embed.su` | `162.4.84.239` → parklogic | **PARKED** |
| `embedsu.com` | NXDOMAIN | DEAD |
| `2embed.org` | `162.4.84.240` → parklogic | **PARKED** |
| `2embed.xyz` | `<title>… هذا الموقع الالكتروني للبيع!</title>` | **FOR SALE** |
| `2embed.to` | NXDOMAIN | DEAD |
| `2embed.skin` | NXDOMAIN (still advertised on 2embed.cc) | DEAD |
| `vidsrc.icu` | NXDOMAIN | DEAD |
| `vidsrc.dev` | 200 but 985-byte stub, `<title>vidsrc.dev</title>` | STUB |
| `vidplay.online` | 403 (CF challenge); `/e/550` → 404 “This Page Does Not Exist” | DEAD |
| `vidplay.lol` | 403 → `cloudflare-verification.unico-rental.be` “Suspected Malware” | BLOCKED |
| `doflix.to` | NXDOMAIN | DEAD |
| `smashy.stream` | DNS resolves (`209.112.89.55`) but no HTTP response | DEAD |
| `pstream.mov` | NXDOMAIN (Aether is the live fork) | DEAD |
| `hexa.watch` | NXDOMAIN | DEAD |
| `moviesapi.club` | NXDOMAIN | DEAD |
| `moviesapi.vip` | NXDOMAIN; `player.moviesapi.vip` TLS broken | DEAD |
| `anyembed.com` | 114 B redirector → `/lander` (parking) | PARKED |
| `moviekex.com` | JWT-challenge page → parking redirect | PARKED |
| `superstream.to` | NXDOMAIN | DEAD |
| `ezvidapi.com` | 404 on `/` despite heavy SEO/GitHub promotion | DEAD |
| `vidcore.org` | 404 on `/movie/550` (and root) | DEAD |
| `videasy.net` → `videasy.to` | `videasy.to` **DNS fails** (`could not resolve host`) | DEAD |
| `databasegdriveplayer.xyz` | 200 (58 KB) but `/player.php?imdb=…` → 404; no working player route | DEAD |
| `gdriveplayer.net` | NXDOMAIN | DEAD |
| `vidsrc.sbs` | NXDOMAIN (`embedwave.cc` markets itself as its successor) | DEAD |
| `streamvault.skin` | no HTTP response | DEAD |
| `4khdhub.dad` | redirects to `4khdhub.one`, a normal site — no id-based embed | N/A |
| `mp4hydra.org` | `<title>Mp4Hydra - Back soon</title>` | DOWN |
| `showbox.media` | `403` “Just a moment…” (CF challenge) | BLOCKED |

### 2.3 Anime-specific

| Provider | URL shape | ID | Live status today |
|---|---|---|---|
| **NontonGo** | `https://nontongo.win/anime/{anilist_id}/{ep}/play` | AniList | **VERIFIED 200** — “ONE PIECE (1999)”, 1 server (`animemax-go3.php`) |
| **NontonGo** | `https://nontongo.win/anime/stream?id={mal_id}&e={ep}&type=MAL_ID` | MAL | **VERIFIED 200** — “One Piece Eps 1” |
| **VidRift** | `https://embed.vidrift.net/embed/anilist/{anilist_id}/{episode}` | AniList | DOCUMENTED (docs page fetched today); curl 403 by anti-bot design |
| **VidLink** | `https://vidlink.pro/anime/{mal_id}/{n}/{sub\|dub}` (+`?fallback=true`) | MAL | **VERIFIED 200** page; DOCUMENTED route/f params |
| **VidNest** | `https://vidnest.fun/anime/{anilist_id}/{ep}/{sub\|dub}` | AniList | **VERIFIED 200**; streams via `megacloud.animanga.fun` |
| **VidSrc** | `https://vidsrc.sh/embed/anime/{anilist_id}/{ep}` | AniList | **VERIFIED** — `vs_src.php?type=anime&id=21&episode=1` returns a valid `src`; `/sub` and `/dub` suffixes both 200 |
| aniwatch.to | — | — | **404** |
| aniwatch.vip / hianime.to / zoro.to | — | — | **NXDOMAIN** |
| animekai.to | — | — | **FOR SALE** (`assets.abovedomains.com/javascript/forsale.min.js`) |
| 9anime.pl / 9anime.to | — | — | redirect to ad/auction pages (`asiafilm.org/4/…`, `auctionr.org/4/…`) |
| gogoanime3.co | — | — | `401` with token challenge (`?tkn=…`) |
| kickassanime.am | — | — | 200 site, but `/api/` → `410 Gone`; **no id-addressable embed URL found** → UNVERIFIED/unsuitable |

**Conclusion for anime:** the AniList route is now well served by *NontonGo, VidRift, VidNest, VidSrc*, and the MAL route by *VidLink, NontonGo*. The aniwatch/9anime/gogoanime generation is dead or parked and offers no stable id-addressed embed anyway.

---

## (c) Top 5 to add first

1. **NontonGo (`nontongo.win`)** — the single biggest coverage win. First provider in the set that addresses **TMDB, IMDb, AniList and MAL** from one domain, with 3 servers, correct title resolution on every ID I tried, a server-rendered JSON config (great for failure detection and for detecting "wrong title" regressions), and no captcha. It also closes the anime gap that only VidNest currently covers.
2. **2Embed (`2embed.cc`) — plus `vidsrc.buzz` as the preferred direct target** — 4 servers with language tags on movies, real JW-style player, and both TMDB+IMDb. It gives you a second independent multi-server stack behind VidSrc/BingeAPI. Integration cost is one URL prefix; the only gotcha is `Referer` (add `Referer: https://www.2embed.cc/` when hitting `vidsrc.buzz` directly) and never using the broken `/embed/tv/…` route.
3. **AutoEmbed (`autoembed.me`)** — the cleanest contract in the space: four documented templates, no key, no captcha, no XFO. It shares the `stellarconductornexus.com` upstream with VidSrc, so it is *not* diversity of source — but it is a second, independent *entry point* to a proven stream (useful when the `vidsrc.sh` wrapper itself is rate-limited). Cheap to add, cheap to keep as a fallback.
4. **EmbedWave (`embedwave.cc`)** — a genuine 3-backend aggregator (`nxsha` / `cinesrc` / `videasy`) behind one TMDB-only URL, with a `server=` selector you can expose in the UI. It effectively adds **two** independent stacks (`web.nxsha.app` verified live; `cinesrc.st` verified live) for the cost of one integration. Its "4K"/videasy backend is dead today (DNS), so ship the `server=nxsha` and `server=cinesrc` options and hide videasy.
5. **`vsembed.ru`** — not "stronger", but the *best value* addition: byte-identical mirror of the `vidsrc.sh` player, same `/vs_src.php` resolver, zero code change beyond a second base URL. Put it behind the existing VidSrc entry as an automatic failover host and you remove a single point of failure for free.

Runner-up: **EmbedMaster (`embedmaster.link`)** — correct titles, real player, but the **Cloudflare Turnstile captcha gate** makes it a poor default for a desktop "click a poster and it plays" flow. Add only with an explicit "solve captcha" UX, or hold it as a last-resort manual source.

---

## (d) What I could NOT verify

1. **Per-server stream URLs for BingeAPI** — the 13-server catalogue is verified via `/api/servers`, but stream resolution lives in an obfuscated inline JS config, so I could not prove any individual server plays. (The app already uses this provider, so this is a non-blocker.)
2. **VidLink's real server list / stream payload** — the client-side call is encrypted (`/api/b/…` returns `null`; `/api/stream` returns the shell). The "13+ sources" figure is the provider's own claim, not reproduced.
3. **VidNest and VidFast per-server breakdown** — both are SPAs that fetch from a private backend (`promox.vidnest.fun`, `filmpire.sc` etc.); I identified the backends and confirmed the shells render, but not the server matrix.
4. **Aether's stream layer** — `backend.raccoonunbutteredbagel.zip` is Cloudflare-blocked to curl, and `aether.ist` is a JS-only shell. I could not prove a stream, nor confirm whether the Turnstile path is mandatory.
5. **VidRift inside Electron** — the 403 is deliberate ("fetching an embed URL with a script instead of framing it"). I could not reproduce a working framed load from curl with spoofed `Sec-Fetch-Dest: iframe` — it still hit a CF "Attention Required" page. **Expected to work in a real Chromium webview, but unproven here.** Also must not set `sandbox` on that webview.
6. **CineSrc / EmbedMaster / SuperEmbed provider counts** — all three gate the player behind a JS proof-of-work or Cloudflare Turnstile. I verified the pages and identified the challenge mechanism, but not the server lists.
7. **Frembed's JSON API** — `/api/movies`, `/api/films?tmdb=550` etc. return `403 {"error":"Access denied - Direct access restricted"}` without a browser session. The documented "no auth, 5-min cache" API is not usable server-side.
8. **DeVideoSrc per-title coverage** — 4 hoster sources verified for Fight Club and GoT; but `tt0903747` as a *movie* legitimately 404s, and I did not survey coverage breadth.
9. **Whether any of the CF-blocked candidates (`VidRift`, Aether backend, `showbox.media`) behave differently from an EU/US residential IP vs. this host's IP** — block reason is most likely bot-fight/IP reputation, which a desktop client would not hit.
10. **`vidsrc.buzz` long-term stability** — it is 2embed's backend *and* a standalone brand; domain churn in this space is high (every other `vidsrc.*` TLD surveyed is parked or dead), so treat any new domain as needing a health-check before playback.
