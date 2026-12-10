# Streambert — streaming sources: how each one is reached and played

Date: 2026-12-10. Scope: every source in the picker, what request the app makes,
how the player or the stream link is obtained, and what happens afterwards.
Code references are file paths; the Arabic endpoint shapes were verified live
(see `docs/ARABIC_SOURCES_REPORT.md`), the embed URL shapes come from the
providers' own documentation and from live checks of the embed pages.

---

## 0. Three tiers, three mechanisms

| Tier | Sources | How a title is found | Who resolves the stream | Where it plays |
|---|---|---|---|---|
| **Global (embed)** | BingeAPI, VidSrc, VidSrc.pk, VidLink, VixSrc, Vidfast, Aether, Vidrift, Vidnest, DeVideoSrc, Frembed, KinoHub | No search. The app already has the TMDB id and builds the provider's embed URL from it | The provider's own player, inside the app's `<webview>` | The provider's player page |
| **Anime** | HiAnime | Title search on the site, after an AniList lookup for the right season title | The app's main process (scrape, then de-obfuscate the embed config) | The app's own local player |
| **Arabic (title-resolved)** | Cinemana, Akwam, AlooyTV, Wecima, Mycima, FaselHD, Lodynet, Shahid4u | Title search on each site, because these sites have no TMDB id | The app's main process (search, match, map episodes, parse the stream) | The app's own local player (FaselHD: its player page in the webview, then the local player) |

Discovery (what the user searches and browses) is always TMDB, plus IMDb and
MDBList rows. No provider is ever searched for a global source: the provider
resolves the title from the id in the URL.

---

## 1. Global (embed) sources

### 1.1 The id a source expects

`src/utils/useSourceId.js` returns the id for the selected source:

- **TMDB id** — used as is, for most sources.
- **IMDb id** (`tt…`) — DeVideoSrc. Fetched from TMDB
  `GET /3/{movie|tv}/{id}/external_ids` (`fetchImdbId` in `src/utils/api.js`),
  cached per session; the player URL stays empty until it arrives.
- **Kinopoisk id** — KinoHub. Resolved through a Wikidata SPARQL query
  (`https://query.wikidata.org/sparql`, property `P2603`), first by TMDB id
  (`P4947` movie / `P4983` series), then by IMDb id (`P345`) as a fallback.

### 1.2 How the player URL is built

`getSourceUrl()` in `src/utils/playerSources.mjs` assembles the URL in this
order:

1. the source's `movieUrl(id)` or `tvUrl(id, season, episode)`;
2. the source's fixed `params`;
3. the accent colour (`colorParam`, with or without `#` depending on the source);
4. the subtitle language (`langParam`, ISO 639-1);
5. the provider's own subtitle language (`subLangParam`, mapped through
   `SUB_LANG_MAPS`, e.g. `ar → ara` for BingeAPI);
6. the preferred audio track language (`audioLangParam`; the app passes TMDB's
   `original_language`, so a Korean drama asks VixSrc for Korean audio);
7. the remembered provider server (`serversParam`, BingeAPI only);
8. any extra parameters.

It returns `null` when the id is not resolved yet, or when a movie-only source
is asked for a series. `getAnimeSourceUrl()` builds the anime route of a source
that has one (AniList id + episode + `sub`/`dub`).

### 1.3 The sources

| Source | Movie URL | Series URL | Id | Parameters the app adds | Notes |
|---|---|---|---|---|---|
| **BingeAPI** `bingeapi` | `https://bingeapi.st/embed/movie/{id}` | `https://bingeapi.st/embed/tv/{id}/{season}/{episode}` | TMDB | `autoplay=1`, `title=0`, `episodes=0`, `next=0`, `autonext=0`, `right_click=0`, `sub_os=1`, `color=<hex>`, `sub_lang=<639-2>`, `servers=<n>` | 12 named servers; posts playback events and accepts a `seek` command; breaks inside a sandboxed frame |
| **VidSrc** `vidsrc` | `https://vidsrc.sh/embed/movie/{id}` | `https://vidsrc.sh/embed/tv/{id}/{season}/{episode}` | TMDB | `autoplay=1`, `ds_lang=<lang>` | `ds_lang` is the subtitle language |
| **VidSrc.pk** `vidsrcpk` | `https://embed.vidsrc.pk/movies/{id}` | `https://embed.vidsrc.pk/tv/{id}/{season}/{episode}` | TMDB or IMDb | none | source menu and audio tracks in its own player; refuses to run sandboxed |
| **VidLink** `vidlink` | `https://vidlink.pro/movie/{id}` | `https://vidlink.pro/tv/{id}/{season}/{episode}` | TMDB | `autoplay=true`, `title=false`, `poster=false`, `nextbutton=false`, `primaryColor=<hex>` | posts `PLAYER_EVENT` |
| **VixSrc** `vixsrc` | `https://vixsrc.to/movie/{id}` | `https://vixsrc.to/tv/{id}/{season}/{episode}` | TMDB | `autoplay=true`, `primaryColor=<hex>`, `lang=<original language>` | `lang` selects the **audio** track |
| **Vidfast** `vidfast` | `https://vidfast.vc/movie/{id}` | `https://vidfast.vc/tv/{id}/{season}/{episode}` | TMDB | `autoPlay=true`, `poster=true`, `title=true`, `pip=hide`, `theme=<hex>`, `sub=<lang>` | loaded with a cleaned User-Agent |
| **Aether** `aether` | `https://aether.ist/media/tmdb-movie-{id}` | `https://aether.ist/media/tmdb-tv-{id}/{season}/{episode}` | TMDB | none | page trimmed by injected CSS |
| **Vidrift** `vidrift` (default) | `https://embed.vidrift.net/embed/movie/{id}` | `https://embed.vidrift.net/embed/tv/{id}/{season}/{episode}` | TMDB | `title=true`, `hide=next,episodes,cast`, `brandColor=<hex>`, `sub=<lang>` | |
| **Vidnest** `vidnest` | `https://vidnest.fun/movie/{id}` | `https://vidnest.fun/tv/{id}/{season}/{episode}` | TMDB | none | anime route `https://vidnest.fun/anime/{anilistId}/{episode}/{sub\|dub}` |
| **DeVideoSrc** `devideosrc` | `https://devideosrc.co/custom/movie/{id}` | `https://devideosrc.co/custom/serial/{id}/{season}/{episode}` | IMDb | `autoplay=1`, `muted=0`, `color=#<hex>` | progress is read from its own player object |
| **Frembed** `frembed` | `https://frembed.rest/embed/movie/{id}` | `https://frembed.rest/embed/serie/{id}?sa={season}&epi={episode}` | TMDB | none | |
| **KinoHub** `kinohub` | `https://on.kinohub.vip/movie/{id}` | — (movies only) | Kinopoisk | none | page trimmed to the player by injected CSS |

BingeAPI server numbers (`src/utils/sourceServers.mjs`): aldebaran 81, sirius 80,
tarazed 94, markab 85, yildun 87, vega 86, mira 93, wezen 84, fomalhaut 82,
nashira 88, botein 92, ogma 91. The provider reports the active server through a
`serverchange` event; the app remembers it per source and title and sends it back
as `servers=<n>` on the next episode.

### 1.4 What the app does once the URL is loaded

- **The guest.** A `<webview>` in the player partition (`persist:player`), with
  `allowpopups="false"`, `allowfullscreen="true"`, and a sandbox attribute that
  is omitted for the sources that break inside one (BingeAPI, VidSrc.pk).
  `src/ipc/webviewGuard.js` validates the URL (http/https only, never a private
  host), strips every dangerous preference (`nodeIntegration`, `webSecurity`,
  `preload`, …), restricts the partition, and denies every permission except
  fullscreen. `X-Frame-Options` and `Content-Security-Policy` response headers
  are removed so providers can be framed; browser downloads from the guest are
  blocked.
- **Injected into every frame.** `src/ipc/playerGuards.js` replaces
  `window.open` with an inert stub, because several providers keep a click
  shield up until a popup "succeeds". `src/ipc/fullscreenBridge.js` wraps the
  Fullscreen API so a fullscreen request goes to the app instead of the window's
  top layer (section 1.5). `src/ipc/siteTweaks.js` injects per-host CSS that
  strips a site down to its player (KinoHub, Aether).
- **Playback position.** Two mechanisms, combined:
  - the main process walks every frame of the guest
    (`query-video-progress` in `src/ipc/player.js`) and reads the `<video>` it
    finds, or DeVideoSrc's `window.meinecloudPlayer` getters;
  - providers that post events to the host are read directly
    (`src/utils/playerEvents.js`, `src/utils/playerEventState.mjs`): BingeAPI
    (`{source:"bingeapi_player", event, info}`) and VidLink / VixSrc
    (`{type:"PLAYER_EVENT", data:{event, currentTime, duration}}`), accepted
    only from the source's declared origin.
  Progress is stored every 5 s; a resume position is applied through
  `seek-video-progress` (frame walk), preceded by BingeAPI's own `seek` command
  when the source supports it.
- **Captions and the app's subtitle layer.** `set-provider-captions` switches
  the provider's captions off or on inside every frame (hls.js, JW Player,
  video.js, Shaka, then a generic text-track pass and a stylesheet for players
  that draw cues into their own DOM). `read-video-time` reads the provider's
  clock for the app's own subtitle overlay. Subtitles come from SubDL and Wyzie
  (`src/ipc/subtitles.js`), are parsed in the renderer
  (`src/utils/subtitleCues.mjs`) and ranked (`src/utils/subtitleRank.mjs`).
- **Stream capture.** The player session watches `*://*/*.m3u8*` and
  `*://*/*.vtt*` requests (`index.js`): the request is let through and the URL is
  sent to the renderer (`m3u8-found`, `subtitle-found`), together with the real
  request headers, which are remembered so an external player can replay them.
  Ad and tracker hosts are cancelled and counted (`src/ipc/blockStats.js`).
- **Downloads.** A captured `.m3u8` is handed to the app's download manager,
  which runs the external downloader the user installed (README: `vid-dl-cli`
  plus ffmpeg). The main process validates the downloader folder, keeps the
  binary path to itself and hands the renderer a token; the download runs as
  `<binary> --cli <url> -f "mp4 (with Audio)" -r best -b 320 -n <name> -d <folder>`,
  and progress is parsed from its output. Sources marked `noDownload` (the
  Arabic tier) never reach this path.
- **External player.** `open-stream-external` launches mpv, then VLC, with the
  remembered `Referer`, `User-Agent` and `Origin` and any captured subtitle URLs.
- **Failover.** When a source fails, `getNextSourceId()` picks the next source in
  the same group, then the following groups, never wrapping around; the choice
  is remembered per title (`SOURCE_FAILOVER_CACHE`) until the user picks a
  source by hand.
- **Pop-out.** The player URL can be opened in a separate window
  (`open-pip-window`); the main webview is parked on `about:blank` so only one
  stream plays, and progress is read from the pop-out's WebContents.

### 1.5 Fullscreen

The app owns fullscreen. A provider's fullscreen button calls
`requestFullscreen()` inside the guest; the bridge intercepts it, reports the
request to the main process, and the renderer fullscreens the **player wrapper**
instead. Everything the app draws (the Next Up prompt, the skip buttons, the
subtitle layer and its panel) is therefore above the provider's video in
fullscreen, exactly as it is outside it. Esc is handled by the browser, and the
host tells the guest's frames what happened so a player that reads
`document.fullscreenElement` stays correct. A guest that still goes native (a
frame the bridge did not reach) falls back to a CSS overlay.

---

## 2. Anime source: HiAnime

`src/ipc/hianime.js`, base URL `https://hianime.fm`. Requests go through
Electron's `net.fetch` (Chromium's network stack), with Node's `https` as a
fallback. The sequence for one episode:

1. **Season title.** For a series, an AniList GraphQL query
   (`https://graphql.anilist.co`) resolves the title of season N, and when the
   requested episode number is past that season's episode count it moves to the
   next related season and renumbers the episode.
2. **Search.** `GET /search?keyword=<title>` → HTML → the `<h3 class="film-name">`
   anchors give `{id, title, jname}`; candidates are tried in order and the
   first normalised title match wins (cached per title).
3. **Episode list.** `GET /api/theme/episode/list/{numericId}` → `{epId, number}`
   for the episodes whose link belongs to that show. Cached for the session.
4. **Server.** `GET /api/theme/episode/servers?episodeId={epId}` → the
   `ZokoAnime` entry for the requested mode (`sub` or `dub`) carries a
   `data-hash`, which is base64 of the embed URL.
5. **Embed config.** `GET <embedUrl>` → `window.__P="<blob>"`; the blob is
   base64 of JSON XOR-ed with the key `otaku-embed-v1` → `{src: <master.m3u8>,
   subtitles: [...]}`. The default subtitle track is taken from it.
6. **Playback.** `set-player-video` starts the local player server, which serves
   an HTML page with `hls.js` and a `<video>`, and proxies the playlist and its
   segments with the embed origin as `Referer` (playlists are rewritten so every
   URI goes through the proxy). The renderer loads
   `http://127.0.0.1:<port>/player?t=<token>` in the webview, so progress,
   seeking and the app's overlays work as they do for any other source.

---

## 3. Arabic sources (title-resolved)

`src/ipc/arabicSources.js` plus the pure modules `arabicTitle.js` (title
normalisation and parsing), `arabicMatch.js` (scoring), `arabicParsers.js` (one
parser per site shape) and `arabicHtml.js`. These sites have no TMDB id, so the
app searches them **by title**. They are offered for every title, because they
carry foreign films and series with Arabic subtitles or dubs as well as Arabic
content.

### 3.1 The pipeline, for every provider

1. **Queries** — `buildQueryTitles()`: the TMDB original title, then the
   localised title, then both with the year appended. The first query that
   returns hits is used.
2. **Domain** — each provider has a list of domains; `withBase()` tries them in
   order, remembers the one that worked and marks a failing domain dead for ten
   minutes.
3. **Search** — one request per site (table 3.2), parsed into candidates
   `{id, title, url, image}`.
4. **Match** — duplicates are removed, then `pickBestCandidate()` scores every
   candidate against every query:
   - hard rejects: a movie result for a series (and the reverse), and a result
     whose season or episode number contradicts the request;
   - score = 0.6 × word-level Dice + 0.4 × bigram Dice, + 0.12 when one title
     contains the other, + 0.06 for a shared prefix, + 0.18 for the year
     (− 0.4 for a different year), + 0.1 for a matching season, + 0.1 for a
     matching episode;
   - below **0.5** the candidate is refused; when a different title is within
     **0.07** of the best one the app does not guess: it returns `needsPicker`
     and the renderer shows the candidates (title, year, poster) in
     `ArabicSourcePicker`.
5. **Season and episode** — the site's own labels are read, never arithmetic on
   internal ids (table 3.3).
6. **Stream** — a parser turns the watch page into a direct MP4 or HLS URL
   (table 3.3).
7. **Verification** — `verifyStream()` confirms the stream is fetchable from
   this machine: `HEAD`, then a ranged `GET` for MP4; the master playlist and its
   first variant for HLS. Several sites hand out tokens that are time-bound or
   bound to another IP, and a dead stream must fail over rather than leave a
   broken player on screen. If the first quality is dead, the other qualities the
   page offered are tried.
8. **Retry** — if nothing verified, the next best candidate of the same provider
   is tried (at most three), and only if it clears the threshold and does not
   contradict the requested season or episode.
9. **Playback** — see 3.5.

### 3.2 The search request, per site

| Provider | Domains (first reachable wins) | Search request | Response → candidates |
|---|---|---|---|
| **Cinemana** | `cinamana.online`, `cinamana.cc`, `cinemana.cc`, `cinamana.vip` | `POST {base}/wp-admin/admin-ajax.php`, form `action=typesense_search&q=<query>&page=1` (`Referer`, `X-Requested-With`) | JSON hits (Typesense) → `parseCinemanaSearch` |
| **Akwam** | `akwam.ss`, `akwam.us` | `GET {base}/search?q=<query>` | HTML → `parseAkwamSearch` |
| **AlooyTV** | `bt.alooy-tv.xyz` | `GET {base}/?s=<query>` (`Referer: {base}/`) | HTML → `parseAlooySearch` |
| **Wecima** | `wecima.sbs` | `GET {base}/ajax/search-api.php?q=<query>` | JSON array → `parseWecimaSearch` |
| **Mycima** | `mycima.house`, `mycima.living`, `mycima.tours` | `GET {base}/` to read the live-search endpoint, then `POST <endpoint>` form `search=<query>` | HTML fragment → `parseMycimaSearch` |
| **FaselHD** | `web12318x.faselhdx.life`, `faselhd.pro`, `faselhd.club` | `POST {base}/wp-admin/admin-ajax.php`, form `action=dtc_live&trsearch=<query>` | HTML fragment → `parseFaselSearch` |
| **Lodynet** | `lodynet.watch` | `GET {base}/wp-content/themes/Lodynet2020/Api/RequestSearch.php?value=<query>` | JSON → `parseLodynetSearch` |
| **Shahid4u** | `shahied-4u.net`, `shahed4u.im` | `GET {base}/search?s=<query>` | HTML → `parseShahidSearch` |

### 3.3 Episode mapping and stream extraction, per site

| Provider | Series → episode | Stream |
|---|---|---|
| **Cinemana** | Every episode is its own post, and every episode page renders the whole series index: `parseCinemanaSeasons` reads the season buttons and the `watch=<id>` anchors. Long seasons are paged with `POST admin-ajax.php action=load_more_episodes&season_id&page&current_post_id`; older posts without an index fall back to searching the exact episode title | `POST {base}/wp-content/themes/EEE/Inc/Ajax/Single/Server.php` form `post_id=<id>` → player HTML → `parseCinemanaServer` (direct URL, HLS, an `acm.php` embed that is fetched and parsed again, a legacy PHP dump). A plain `RE_RENDER_NOW` means no stream |
| **Akwam** | Series page → `parseAkwamEpisodes` (`الحلقة-N` links) → episode page → `parseAkwamWatchLink` → watch page | JSON-LD `contentUrl` (`parseAkwamContentUrl`) plus `parseAkwamQualities` for the quality menu. `downet.net` / `dl365s.com` are requested over plain `http` (invalid TLS) |
| **AlooyTV** | Watch page → `parseAlooyWatch` (season blocks and episode links); the chosen episode's page is fetched | `<video><source src>` from that page; truncated URLs are skipped. The MP4 host answers 302 to a decoy video unless `Referer: {base}/` is sent, so the Referer is always sent and **redirects are not followed** |
| **Wecima** | Series page → `parseWecimaSeasons` → season page → `parseWecimaEpisodes` | Episode page → `parseWecimaServers` → the `okstream.online` server (the visible labels are shuffled) → its embed HTML → `parseOkstreamEmbed` (packed JW config) → master `.m3u8` and any subtitle tracks. That host refuses any `Referer`, so none is sent |
| **Mycima** | Only per-episode pages exist; the chosen candidate must carry exactly the requested season and episode (`matchesEpisode`) | Watch page → `parseMycimaWatch` (`?edn_player=` URL) → player page (`Referer` = watch page) → `parseMycimaPlayer` (`const videoUrl`) |
| **FaselHD** | Seasons entry → `parseFaselSeasons` → season page → `parseFaselEpisodes` | Episode page → `parseFaselPlayerUrls` (`video_player?player_token=…`). The stream is **not** in the HTML: the resolver returns `kind: "webview"`, the renderer loads that page in the webview, reads `jwplayer().getPlaylistItem().file` (`extractJwFile` in `src/utils/arabicSourceFlow.js`) and plays it in the local player. The URL is IP- and time-bound |
| **Lodynet** | Search results are per-episode posts; the candidate must match the requested season and episode | Page → `parseLodynetServers` (base64 embeds in `PostData.ServersWatch`) → the `vinovo` server → the Vinovo chain (3.4) |
| **Shahid4u** | Entry page → `parseShahidWatchLink` → watch page → `parseShahidWatchMeta` (key, CSRF token, resolve URL, servers, honeypot tokens) | `POST {resolveUrl}` JSON `{key, token, human_signal: null}` with `X-CSRF-TOKEN`, `X-Requested-With`, `X-FP-Event-ID`, `Origin`, `Referer` and the session cookie → `{ok, url}` → wrapper page → `parseShahidWrapper` (iframe) → the Vinovo chain. A `data-honeytoken` token is never used |

### 3.4 The shared Vinovo chain (Lodynet and Shahid4u)

1. `GET {origin}/e/{code}` with `Referer` → `parseVinovoEmbed` (meta token and
   the `data-base` CDN host).
2. `POST {origin}/api/file/url/{code}` form `recaptcha=&token=<meta token>` with
   `Origin`, `Referer`, `X-Requested-With` and the cookies of that page →
   `parseVinovoToken`.
3. Stream: `{data-base}/stream/{token}` as MP4. The CDN rejects requests without
   a `User-Agent`, so one is sent. Tokens last about six hours.

### 3.5 Playback of an Arabic stream

`src/ipc/arabicPlayer.js` starts a local HTTP server on `127.0.0.1` with a
per-session token and serves:

- `/player?t=<token>` — an HTML page with `hls.js` and a `<video>`, a quality
  menu for the direct MP4 variants a provider offered, and an optional subtitle
  `<track>`;
- `/proxy?t=<token>&url=<encoded>` — every media request, with exactly the
  headers the provider needs and the redirect policy it requires (AlooyTV:
  none);
- `/hls.js?t=<token>` — the bundled player library.

Hardening: loopback only, `Host` check, an SSRF guard on every proxied target,
and a strict CSP with a nonce. When the origin rejects a media request (an
expired token), the server reports it and the renderer re-resolves the source
instead of leaving a dead player on screen.

### 3.6 What these sources do not offer

- **No separate subtitle tracks** on most of them (Arabic is burned in or the
  item is dubbed), so the picker hides the subtitle selector for this group. The
  exceptions are the tracks Wecima's embed exposes and Vinovo's on-demand
  `.srt`/`.vtt`.
- **No downloads**: their streams never pass through the `.m3u8` interceptor, so
  the download button is hidden for the group.
- **No in-provider server picker** in the app: the app picks the server it knows
  how to extract (for example Wecima's `okstream.online`, Shahid4u's `vinovo`).

### 3.7 The HTTP layer

`src/ipc/arabicHttp.js`: plain Node `http`/`https` with a browser User-Agent,
`Accept-Encoding: identity`, keep-alive agents, a cookie jar shared across one
resolve run (per host), a 20 s timeout, a 6 MB response cap, and an SSRF guard
that resolves the host and refuses private or loopback addresses. Header values
with non-ASCII characters (Arabic slugs in `Referer` / `Origin`) are
percent-encoded. Redirects are followed unless a provider forbids it.

---

## 4. What the app never does

- It never searches a global source: those are addressed by id, and the
  provider's player resolves the title.
- It never parses a global provider's page for a stream URL. It reads the
  `<video>` clock and text tracks for progress, seeking, captions and
  fullscreen, and captures `.m3u8` / `.vtt` requests as they pass, but the
  stream itself belongs to the provider's player.
- It never caches a stream URL for the title-resolved sources: tokens expire
  (about 24 h on downet/dl365s, about 6 h on Vinovo, per request and IP-bound on
  FaselHD), so every play resolves again.
- It never follows AlooyTV's MP4 redirect, never sends a `Referer` to
  `okstream.online`, and never uses a honeypot token on Shahid4u.

---

## 5. File map

| Concern | Files |
|---|---|
| Source table, URL building, capabilities | `src/utils/playerSources.mjs`, `src/utils/api.js` |
| Id resolution | `src/utils/useSourceId.js`, `src/utils/api.js` |
| Provider server preference | `src/utils/sourceServers.mjs`, `src/utils/sourceServerStore.js` |
| Player pages (webview, overlay, menus) | `src/pages/TVPage.jsx`, `src/pages/MoviePage.jsx` |
| Guest validation and injected scripts | `src/ipc/webviewGuard.js`, `src/ipc/playerGuards.js`, `src/ipc/fullscreenBridge.js`, `src/ipc/siteTweaks.js` |
| Progress, seeking, captions, subtitle clock | `src/ipc/player.js`, `src/utils/playerEvents.js`, `src/utils/playerEventState.mjs`, `src/utils/usePlayerSeek.js` |
| App subtitle layer | `src/utils/useAppSubtitles.js`, `src/utils/subtitleCues.mjs`, `src/utils/subtitleRank.mjs`, `src/components/PlayerSubtitleOverlay.jsx`, `src/components/PlayerSubtitleMenu.jsx`, `src/ipc/subtitles.js`, `src/ipc/subtitleArchive.js` |
| Stream capture, downloads, pop-out, external player | `index.js`, `src/ipc/downloads.js`, `src/ipc/blockStats.js`, `src/ipc/player.js` |
| HiAnime | `src/ipc/hianime.js` |
| Arabic tier | `src/ipc/arabicSources.js`, `arabicHttp.js`, `arabicTitle.js`, `arabicMatch.js`, `arabicParsers.js`, `arabicHtml.js`, `arabicPlayer.js`, `src/utils/arabicSourceFlow.js`, `src/components/ArabicSourcePicker.jsx`, `src/components/ArabicSourceLoader.jsx` |
| Verified endpoint shapes for the Arabic tier | `docs/ARABIC_SOURCES_REPORT.md` |
