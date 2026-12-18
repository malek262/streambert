# Streambert — streaming sources: how each one is reached and played

Network and provider artwork share a renderer. Netflix uses a bundled full
wordmark. Other brands reuse the first working image in the session.

Poster overlays reuse the existing rating and genre metadata. IMDb takes
precedence when available; the TMDB fallback carries its own mark.

**Company marks (2026-12-15).** A detail page shows the companies that produced
a title, taken from `production_companies` on the TMDB title endpoint for both
films and series. The row no longer shows a series' broadcast network or a
film's watch providers, and its cache key is separate from the old one, so no
stale network entry is reused. The filter lists keep their own shapes: the
network picker shows wide wordmarks, the service picker shows square app icons
beside the full service name. Rating marks are bundled locally.

**Astra source boundary (2026-12-13).** Home and View all share the same
ranked feeds. Catalog selection is explicit: an MDBList quota error no longer
appends unrelated TMDB results. Public IMDb charts, lists and searches retain
their IMDb origin when expanded. The built-in player marks its document so
external keyboard controls skip it; the arrow interval is ten seconds.

Date: 2026-12-10 (after the audit in `docs/SOURCES_AUDIT_REPORT.md`), with a
2026-12-11 follow-up for native EmbedWave playback and IPTV.
Scope: on-demand sources in the picker and the separate IPTV route. The audit
and its smoke runs are historical evidence; the follow-up describes work in
progress, not a new live playback verification.

---

## 0. On-demand tiers and playback mechanisms

| Tier | Sources | How a title is found | Who resolves the stream | Where it plays |
|---|---|---|---|---|
| **Global (embed)** | BingeAPI, VidSrc, VidSrc.pk, VidLink, VixSrc, Vidfast, Aether, Vidrift, Vidnest, DeVideoSrc, Frembed, NontonGo, 2Embed, AutoEmbed, EmbedWave (web) | No search. The app already has the TMDB id and builds the provider's embed URL from it | The provider's own player, inside the app's `<webview>` | The provider's player page |
| **Global (native)** | EmbedWave | No search. The app asks `web.nxsha.app` for the provider catalog and the files each provider offers | The app's main process (catalog, ranking, stream verification) | The app's own local player |
| **Anime** | HiAnime | Title search on the site, after an AniList lookup for the right season title | The app's main process (scrape, then de-obfuscate the embed config) | The app's own local player |
| **Arabic (title-resolved)** | Cinemana, Akwam, AlooyTV, Wecima, Mycima, FaselHD, Shahid4u (Lodynet is switched off) | Title search on each site, because these sites have no TMDB id | The app's main process (search, match, map episodes, parse the stream) | The app's own local player (FaselHD: its player page in the webview, then the local player) |

On-demand discovery starts with TMDB, plus IMDb and MDBList rows. Global
sources are addressed by ID, not title search. IPTV has its own sidebar route
and provider directory (§6); it is not a movie or series source.

**Nothing swaps the source behind the user's back.** A resolver error or a dead
host is shown as a diagnosis. Global web embeds that fail three times in a row
are marked unavailable until their cooldown expires.

**EmbedWave has a native resolver** (§1.6); `embedwave` keeps the provider's
web player as an explicit last resort.

---

## 1. Global (embed) sources

### 1.1 The id a source expects

`src/utils/useSourceId.js` returns the id for the selected source:

- **TMDB id** — used as is, for most sources.
- **IMDb id** (`tt…`) — DeVideoSrc. Fetched from TMDB
  `GET /3/{movie|tv}/{id}/external_ids` (`fetchImdbId` in `src/utils/api.js`),
  cached per session; the player URL stays empty until it arrives.

A Kinopoisk id resolver (`fetchKinopoiskId`, Wikidata `P2603`) still exists in
`src/utils/api.js`; no source in the picker needs it since KinoHub was dropped.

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
that has one: AniList id + episode + `sub`/`dub`, or the MyAnimeList id for the
one provider keyed by MAL (VidLink). A provider with a byte-identical mirror
(`altHosts`) can be loaded from that origin instead (`urlWithHost`).

### 1.3 The sources

| Source | Movie URL | Series URL | Id | Parameters the app adds | Notes |
|---|---|---|---|---|---|
| **BingeAPI** `bingeapi` | `https://bingeapi.st/embed/movie/{id}` | `https://bingeapi.st/embed/tv/{id}/{season}/{episode}` | TMDB | `autoplay=1`, `title=0`, `episodes=0`, `next=0`, `autonext=0`, `right_click=0`, `sub_os=1`, `color=<hex>`, `sub_lang=<639-2>`, `servers=<n>` | 13 named servers; posts playback events and accepts a `seek` command; breaks inside a sandboxed frame |
| **VidSrc** `vidsrc` | `https://vidsrc.sh/embed/movie/{id}` | `https://vidsrc.sh/embed/tv/{id}/{season}/{episode}` | TMDB | `autoplay=1`, `ds_lang=<lang>` | `ds_lang` is the subtitle language; mirror `https://vsembed.ru`; anime route `/embed/anime/{anilistId}/{episode}` |
| **VidSrc.pk** `vidsrcpk` | `https://embed.vidsrc.pk/movies/{id}` | `https://embed.vidsrc.pk/tv/{id}/{season}/{episode}` | TMDB or IMDb | none | source menu and audio tracks in its own player; refuses to run sandboxed |
| **VidLink** `vidlink` | `https://vidlink.pro/movie/{id}` | `https://vidlink.pro/tv/{id}/{season}/{episode}` | TMDB | `autoplay=true`, `title=false`, `poster=false`, `nextbutton=false`, `primaryColor=<hex>` | posts `PLAYER_EVENT`; anime route `/anime/{malId}/{episode}/{sub\|dub}` |
| **VixSrc** `vixsrc` | `https://vixsrc.to/movie/{id}` | `https://vixsrc.to/tv/{id}/{season}/{episode}` | TMDB | `autoplay=true`, `primaryColor=<hex>`, `lang=<original language>` | `lang` selects the **audio** track |
| **Vidfast** `vidfast` | `https://vidfast.vc/movie/{id}` | `https://vidfast.vc/tv/{id}/{season}/{episode}` | TMDB | `autoPlay=true`, `poster=true`, `title=true`, `pip=hide`, `theme=<hex>`, `sub=<lang>` | loaded with a cleaned User-Agent |
| **Aether** `aether` | `https://aether.ist/media/tmdb-movie-{id}` | `https://aether.ist/media/tmdb-tv-{id}/{season}/{episode}` | TMDB | none | page trimmed by injected CSS |
| **Vidrift** `vidrift` (default) | `https://embed.vidrift.net/embed/movie/{id}` | `https://embed.vidrift.net/embed/tv/{id}/{season}/{episode}` | TMDB | `title=true`, `hide=next,episodes,cast`, `brandColor=<hex>`, `sub=<lang>` | never sandboxed (its docs: a `sandbox` attribute breaks it); anime route `/embed/anilist/{anilistId}/{episode}` |
| **Vidnest** `vidnest` | `https://vidnest.fun/movie/{id}` | `https://vidnest.fun/tv/{id}/{season}/{episode}` | TMDB | none | anime route `https://vidnest.fun/anime/{anilistId}/{episode}/{sub\|dub}` |
| **DeVideoSrc** `devideosrc` | `https://devideosrc.co/custom/movie/{id}` | `https://devideosrc.co/custom/serial/{id}/{season}/{episode}` | IMDb | `autoplay=1`, `muted=0`, `color=#<hex>` | progress is read from its own player object |
| **Frembed** `frembed` | `https://frembed.rest/embed/movie/{id}` | `https://frembed.rest/embed/serie/{id}?sa={season}&epi={episode}` | TMDB | none | |
| **NontonGo** `nontongo` | `https://nontongo.win/embed/movie/{id}` | `https://nontongo.win/embed/tv/{id}/{season}/{episode}` | TMDB or IMDb | none | 1 live server of 3, and it loads VidNest; the other two answer 502/504 (2026-12-11). Anime route `/anime/{anilistId}/{episode}/play` |
| **2Embed** `twoembed` | `https://2embed.cc/embed/{id}` | `https://2embed.cc/embedtv/{id}&s={season}&e={episode}` | TMDB | none | 4 servers; season/episode travel in the path |
| **AutoEmbed** `autoembed` | `https://autoembed.me/movie/tmdb/{id}` | `https://autoembed.me/tv/tmdb/{id}-{season}-{episode}` | TMDB | none | shares its upstream with VidSrc |
| **EmbedWave (web)** `embedwave` | `https://web.nxsha.app/embed/movie/{id}?server=awsply&disable_app_ad=true&disable_dl_button=true&autoplay=1` | `https://web.nxsha.app/embed/tv/{id}/{season}/{episode}?server=awsply&disable_app_ad=true&disable_dl_button=true&autoplay=1` | TMDB | none | last-resort fallback, never sandboxed. `embedwave.cc` is only a wrapper: it renders this iframe and forwards **no** query parameter (`server=` included), and its 4K backend `player.videasy.net` is DNS-dead. The native entry below is the real source |

BingeAPI server numbers (`src/utils/sourceServers.mjs`): aldebaran 81, sirius 80,
tarazed 94, markab 85, yildun 87, vega 86, mira 93, wezen 84, fomalhaut 82,
nashira 88, botein 92, ogma 91, regulus 95. The provider reports the active
server through a `serverchange` event; the app remembers it per source and title
and sends it back as `servers=<n>` on the next episode.

**Health and availability.** Before a global source is loaded, the main process
probes its origin (`check-source-health`, `src/ipc/sourceHealth.js`) with
browser-like headers and reports only host-level failures (DNS, TLS, connection,
5xx): a bot check or a 403 means the host is alive. A source with a mirror is
retried on the mirror; otherwise the failure is recorded
(`src/utils/sourceHealth.js`, three consecutive failures → unavailable for 30
minutes) and shown, and the source appears greyed out in the picker until the
cooldown expires. Loads that fail inside the guest (`did-fail-load`, main frame,
not a cancelled navigation) count as failures; a finished load clears the streak.
A source that cannot be resolved at all today (Lodynet) is listed with
`disabled` and cannot be picked.

### 1.4 What the app does once the URL is loaded

- **The guest.** A `<webview>` in the player partition (`persist:player`), with
  `allowpopups="false"`, `allowfullscreen="true"`, and a sandbox attribute that
  is omitted for the sources that break inside one (BingeAPI, VidSrc.pk,
  Vidrift).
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
  strips a site down to its player (Aether).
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
- **Downloads.** A captured `.m3u8`, or the stream a title-resolved source
  resolved, is downloaded by the app's own engine (`src/ipc/downloader.js`): the
  playlist is parsed (master → best variant, AES-128 keys, byte ranges, init
  maps, a separate audio rendition), segments or byte ranges are fetched in
  parallel with the headers the player used, an interrupted download resumes,
  a body that is not media is refused instead of being written, and the
  container is sniffed before the file gets its extension. A transport stream is
  remuxed to MP4 when ffmpeg exists, otherwise it stays `.ts`. Subtitle files are
  saved next to the video as `<name>.<lang>.<ext>`. The external `vid-dl-cli`
  binary remains an optional engine, no longer a requirement.
- **External player.** `open-stream-external` launches mpv, then VLC, with the
  remembered `Referer`, `User-Agent` and `Origin` and any captured subtitle URLs.
- **No silent failover.** A failing source is reported, not replaced. The old
  chain helper (`getNextSourceId`) still exists and skips switched-off sources,
  but the player pages no longer use it.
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

- **Reporting is redundant on purpose.** The first version reported through
  `console.log` only, and a provider that replaces every console method with a
  stub silenced it: on `bingeapi.st` all of `log`, `info`, `warn`, `error`,
  `debug`, `trace` and `dir` are `function(){}`, so the button flipped the
  page's own fullscreen state (the icon changed) while the app never heard
  about it. The signal now goes out through **every** console method, and the
  main process also **polls** the frames' own state (`window.__streambertFullscreen`,
  every 900 ms) and reports a change whichever channel notices it first.
- **The most recent transition decides.** A guest has several frames (ads,
  embeds) and each carries its own state with the moment it last changed; the
  poll reads the newest one. A frame the host merely told "you are fullscreen"
  can therefore never outvote the frame that just asked to leave — which is
  what left a viewer stuck in fullscreen before.
- **Esc works from inside the guest.** When the app fullscreens the window
  itself the browser never sees the key, so the bridge listens for it and
  leaves fullscreen; the host does the same for a key pressed in the app's UI.
- **The window goes fullscreen when the browser refuses the element.** The host
  page fullscreens its player wrapper, but a frame with no user gesture of its
  own can be refused; the app then fullscreens the window (`set-window-fullscreen`)
  instead of leaving the player enlarged inside a windowed app, and follows
  the window back out (`window-fullscreen-changed`).
- **A frame that is (re)injected while the app is fullscreen is told so**, so a
  server switch does not read as a request to leave fullscreen, and a frame
  that carries no bridge at all (a navigation in flight) says nothing.
- **Verified live**: the player's own fullscreen button enters and leaves on
  `bingeapi.st/embed/tv/239385/1/8` with the console completely stubbed, and in
  the assembled app a custom channel's player page enters fullscreen, leaves it
  on a second press and leaves it on Esc.

### 1.6 Native EmbedWave resolver (`web.nxsha.app`)

`src/ipc/embedwave.js`, source id `embedwaveNative`. The provider's own player
cannot be fixed from outside: its "Ready" badge mirrors a static `status`
field, its order is a hard-coded priority, and it plays `sources[0]` after a
language-only sort (a 360p file can win). So the app owns the source list.

- **API.** `GET /api/servers` (provider catalog for a title) and
  `GET /api/sources` (the files one provider offers). Both travel AES-256-CBC
  encrypted in a `q` parameter (CryptoJS `Salted__` envelope, MD5 KDF, base64url
  without padding). The key lives in the main process only; it is read from the
  provider's bundle (with the shipped constant as a fallback) and re-read when a
  response stops decrypting.
- **Catalog.** Local embeds (`em-*`, third-party iframes), the cookie-gated
  provider and disabled rows are dropped. Every other row is kept, including the
  ones the provider marks `web_support: false`, because they return direct files
  the app can play itself.
- **Labels.** Resolution, file size, audio languages and release tags are parsed
  from the free-text label (`Original Audio : 1080p - [NX]`,
  `HubCloud | 1080p | 1.72 GB | WEB-DL`, `Purstream · pulse · 4K · VOSTFR`). A
  segment that names a subtitle language (`Arabic sub`, `VOSTFR`) is not an audio
  track.
- **Automatic selection.** `1000 × resolution rank + 100 × audio match + 20 ×
  best tag tier + min(size, 5 GB) − min(latency, 4 s)`, tie-broken by the pinned
  provider, the provider's own priority and the shorter label. The best tag tier
  counts once, so a `BluRay HDR HEVC` label never outranks 4K by stacking.
- **Picker order and retry.** Servers with playable catalog entries come first,
  sorted by best playable resolution (highest first), then by response latency
  (lowest first). This is catalog response time, not stream throughput. The file
  list puts playable entries first, then higher resolutions. A timed-out,
  skipped or unavailable row remains a manual retry target for that provider,
  not a trigger for another sweep. A retry can still fail.
- **Health.** A per-provider EWMA of catalog response time (start 1.5 s, α = 0.3)
  is kept in memory and mirrored to `embedwave.json` in userData. Transport
  failures can put the provider in a 10-minute cooldown for automatic sweeps.
  A provider that simply has nothing for this title is cached for that title
  only and stays healthy for the next one.
- **Startup.** The bounded sweep queries up to six providers at once (up to 4 s
  each, within a 6 s catalog budget) and reports progress as providers answer.
  The loader distinguishes checking servers, opening a selected file and
  starting the player. An `about:blank` guest load does not dismiss the loader;
  the local player then handles media readiness and buffering (§3.5).
- **Verification.** The chosen stream is fetched with the exact headers the
  local player will send. A refused referer is retried once with the provider
  referer; an HTML answer means the URL is a landing page and the next candidate
  is tried. When every candidate refuses, the resolver reports it instead of
  starting a blank player.
- **Not playable.** Landing pages that need the provider's own second hop
  (`pixel.hubcloud.mov`, `hubcloud.mov/drive/…`, `pixeldrain.dev`), embedded
  players and containers the app's player cannot demux (MKV, AVI) are returned
  with a reason and never auto-picked.
- **Current selection vs. pin.** A persistent badge in the windowed player
  names the resolved server and file even when controls fade. The picker marks
  both rows separately from the pin; a pending selection is not marked current.
  The marker identifies the verified selection handed to the player, not a live
  quality reading. A pin saves a per-title provider, resolution and audio
  preference (`src/utils/sourceServerStore.js`), not a stream URL. When the
  pinned provider has no playable catalog entry, ranking can choose another
  provider without clearing the pin.
- **Headers.** `castle` needs `Referer: https://web.nxsha.app/` (403 without it,
  403 with a foreign one); `mahalala` needs nothing. Every other provider is
  probed, and the provider referer is applied when the first attempt is refused.
- **The provider's own subtitles.** `GET /api/subtitles` (same encrypted
  envelope) returns one OpenSubtitles file per language for the episode — the
  exact list the provider's own player shows in its subtitle menu. The resolver
  fetches it alongside the sweep (a 2 s budget, cached 30 minutes, never a
  reason to delay playback) and hands the tracks to the player, which lists them
  in its subtitle menu. The URI is a public `dl.opensubtitles.org` link; the
  local proxy follows its redirect and serves the file as WebVTT.
- **Playback rejection.** A media-origin rejection after resolution does not
  trigger another EmbedWave sweep or a server switch. The viewer can retry the
  current stream or choose a different server or file.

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
parser per site shape), `arabicHtml.js`, `arabicDomains.js` (seed → origin) and
`arabicCache.js` (persisted origins and the Akwam index). These sites have no
TMDB id, so the app searches them **by title**. They are offered for every
title, because they carry foreign films and series with Arabic subtitles or dubs
as well as Arabic content.

### 3.1 The pipeline, for every provider

1. **Queries** — `buildQueryTitles()`: the TMDB original title, then the
   localised title, then both with the year appended, then (series only) the
   season/episode-qualified form `«title» الموسم «ordinal» الحلقة «n»`. The
   qualified query is an **addition**, never a replacement: these search engines
   treat the extra tokens as OR terms and re-rank. Wecima's live search is
   AND-style and receives the bare titles only (`buildBareQueryTitles`).
   - **The provider's own name for the title.** These sites index a show under
     the name its audience uses: 5 320 of the 5 734 series in Akwam's sitemap
     index are Arabic-titled, and an English query cannot match any of them.
     The renderer therefore fetches TMDB's alternative titles for the
     Arabic-speaking markets (`/tv| movie/{id}/alternative_titles`, cached a
     week, never allowed to delay playback) and passes them as `altTitles`.
   - **Second pass, never a downgrade.** A resolve runs with the title the
     viewer knows first. Only when it finds nothing at all — no title, no
     stream — does it run again with the alternative titles added. A dead
     stream, an ambiguous pick or a title the viewer chose is never retried
     this way, and when the asked title matches cleanly it always decides, so
     an alternative title can never outrank or muddy it.
2. **Domain** — every provider keeps a short list of **stable seeds**
   (`arabicDomains.js`): hosts that only redirect, never a versioned host as the
   fixed base. On a resolve the app fetches a seed with redirects followed and
   adopts the origin of the final response for the whole run; any later answer
   from our own base that ends on another origin moves the base again (these
   sites rotate while the app is running). The last-known-good origin is
   persisted per provider and health-checked before it is trusted; when it
   fails the seeds are re-probed. Only a host-level failure (DNS, TLS,
   connection, 5xx) marks a host dead for ten minutes — a 404 on one post, a
   403 from a bare POST or a 429 rate limit never does. The seed probe is also
   the session warm-up (FaselHD's `admin-ajax` answers 403 cold).
   - **A versioned host is discovered, not guessed.** When no seed answers, a
     provider that publishes its current host on a landing page is asked for it
     (`LANDINGS` in `arabicDomains.js`: AlooyTV's `ilooytv.com` links the live
     `alooytvNN.xyz`), and the discovered origin is probed like a seed.
3. **Search** — every query runs and the results are merged once
   (`searchAll`); a query that fails does not hide the others, and a host-level
   failure with nothing found moves to the next seed. Providers that page walk
   their pages (Cinemana 48/page, Shahid4u and Lodynet `/search/<q>/page/<n>/`).
4. **Match** — duplicates are removed, rows without an absolute URL and rows
   whose only label is their own link are dropped, then `pickBestCandidate()`
   scores every candidate against every query:
   - hard rejects: a movie result for a series (and the reverse), and a result
     whose season or episode number contradicts the request;
   - score = 0.6 × word-level Dice + 0.4 × bigram Dice, + 0.12 when one title
     contains the other, + 0.06 for a shared prefix, + 0.18 for the year
     (− 0.4 for a different year; the provider's own `year` field counts when
     the title carries none), + 0.1 for a matching season, + 0.1 for a matching
     episode;
   - below **0.5** the candidate is refused; when a different title is within
     **0.07** of the best one the app does not guess — unless one of the two
     covers the whole query while the other is only a fragment of it ("Creature"
     inside "Gyeongseong Creature" is another show, not a rival): it returns `needsPicker`
     and the renderer shows the candidates (title, year, kind, season, poster)
     in `ArabicSourcePicker`. A per-episode provider whose best match is a post
     for another episode falls back to the base-title match and reaches the
     episode through the site's own index or episode list.
5. **Season and episode** — the site's own labels are read, never arithmetic on
   internal ids (table 3.3). A season block that names another season is never
   played; an unmarked single season is.
6. **Stream** — a parser turns the watch page into a direct MP4 or HLS URL
   (table 3.3).
7. **Verification** — `verifyStream()` confirms the stream is fetchable from
   this machine: `HEAD`, then a ranged `GET` for MP4 (a 3xx is followed when the
   source allows redirects and is dead when the player would refuse it); for HLS
   the master playlist, its first variant **and that variant's first segment**
   (an IP-bound CDN answers 200 for manifests and 403 for media). If the first
   quality is dead, the other qualities the page offered are tried.
8. **Retry** — if nothing verified, the next best candidate of the same provider
   is tried (at most three). The queue is built once, from the first ranking,
   and only keeps candidates that clear the threshold and do not contradict the
   requested season or episode.
9. **Playback** — see 3.5. A resolver error is shown to the user; nothing
   switches to another server on its own.

### 3.2 The search request, per site

| Provider | Seeds (first reachable wins) | Search request | Response → candidates |
|---|---|---|---|
| **Cinemana** | `cinamana.online`, `cinamana.cc`, `cinemana.cc` | `POST {base}/wp-admin/admin-ajax.php`, form `action=typesense_search&q=<query>&page=<n>` (`Referer`, `X-Requested-With`), up to 3 pages while a page is full | JSON hits (Typesense, `found` tells the total) → `parseCinemanaSearch` |
| **Akwam** | `akwam.ss`, `akwam.net` | `GET {base}/search?q=<query>` first (≈46 KB, ≈1.5 s) → `parseAkwamSearch`. Only when that has no candidate of the wanted kind and season does it fall back to `GET {base}/sitemap.xml` → the `series-N` / `movies-N` child sitemaps (`parseAkwamSitemap`, cached for a day) | search rows or sitemap entries → candidates with kind, id, exact title and season |
| **AlooyTV** | `n.alooytv19.xyz`, `alooytv19.xyz`, then the `ilooytv.com` landing page | `GET {base}/search?q=<query>` (`Referer: {base}/`). The old `bt.alooy-tv.xyz` host only redirects to a landing page, so it is no longer a seed | HTML → `parseAlooySearch` (anchors whose text is a URL are dropped) |
| **Wecima** | `wecima.digital`, `wecima.energy` | `GET {base}/` for `var WecimaPro = {ajax, nonce}`, then `POST <ajax>` form `action=wecima_live_search&nonce=<nonce>&q=<query>` (bare titles, cap 8), **and** `GET {base}/wp-json/wp/v2/search?search=<query>&per_page=20`, which needs no nonce and is not capped | `{"success":true,"data":{"items":[…]}}` → `parseWecimaSearch`, plus the REST array → `parseWecimaRestSearch` |
| **Mycima** | `mycima.directory`, `mycima.coupons`, `mycima.house` | `POST {base}/filtering/` form `keywords=<query>` (`Referer`, `Origin`, `X-Requested-With`); GET on that path is Cloudflare-403 | HTML `#MainFiltar` block → `parseMycimaSearch` |
| **FaselHD** | `faselhd.pro` (redirects to the current `webNNNNNx` host) | homepage warm-up, then `POST {base}/wp-admin/admin-ajax.php` form `action=dtc_live&trsearch=<query>` at ~1 request/s with a 429 retry (page reads retry the same way) | HTML fragment → `parseFaselSearch`. Cards link to `/movies/`, `/seasons/`, `/series/`, `/episodes/` **or a category-prefixed variant** (`/asian-series/`, `/asian-episodes/`, …); the pathname is matched, never the raw href, because the share links embed a whole episode URL in their query string |
| **Lodynet** (switched off) | `lodynet.watch` | `GET {base}/?s=<query>` → `/search/<query>/` (+ `/page/<n>/`) | HTML → `parseLodynetSearchPage` |
| **Shahid4u** | `shiid4u.here`, `shhed4u.net`, `shahied-4u.net` (`shahid4u.top` answers 200 but is a stale mirror without the catalogue) | `GET {base}/search?s=<query>`; `/?s=` answers with the homepage and never returns a hit | `a.show-card` → `parseShahidSearch` (title, category, episode badge, `/episode/` vs `/film/`) |

### 3.3 Episode mapping and stream extraction, per site

| Provider | Series → episode | Stream |
|---|---|---|
| **Cinemana** | Every episode is its own post, and every episode page renders the whole series index: `parseCinemanaSeasons` reads the season buttons and the `watch=<id>` anchors. Long seasons are paged with `POST admin-ajax.php action=load_more_episodes&season_id&page&current_post_id`; older posts without an index fall back to searching the exact episode title | `POST {base}/wp-content/themes/EEE/Inc/Ajax/Single/Server.php` form `post_id=<id>` → player HTML → `parseCinemanaServer` (direct URL, HLS, an `acm.php` embed that is fetched and parsed again, a legacy PHP dump). A plain `RE_RENDER_NOW` means no stream. An HLS URL is played through the site's own proxy `{base}/cinema-stream?url=<encoded>`: the raw CDN URL carries the site's egress IP in its path and answers 403 from the app, while the proxy rewrites master, variants and segments |
| **Akwam** | Series page → `parseAkwamEpisodes` → episode page → `parseAkwamWatchLink` → watch page. The episode links come in two shapes — `/episode/<id>` and `/episode/<id>/<series>/الحلقة-<N>` — and each episode is rendered twice (a text row and its thumbnail), so the number is read from the row text, then the thumbnail `alt`, then the slug, and rows are deduplicated by URL | JSON-LD `contentUrl` (`parseAkwamContentUrl`) plus `parseAkwamQualities` for the quality menu, over `https` |
| **AlooyTV** | Watch page → `parseAlooyWatch` (season blocks labelled `s12` / `s 13` and episode links); the chosen episode's page is fetched | `<video><source src>` from that page; truncated URLs are skipped. The file is a real MP4 served as `image/jpeg` with a `.jpg` name, so the site `Referer` is always sent, **redirects are never followed** (the host 302s to an archive.org decoy without it) and the local player forces `Content-Type: video/mp4` |
| **Wecima** | Page → `parseWecimaSeasons` (`<li><a data-season="…">`) → `pickSeason` → `parseAjaxtConfig` (`AjaxtURL`, `post_id`) → `POST {AjaxtURL}Single/Episodes.php` form `season=<id>&post_id=<id>` → `parseWecimaEpisodes` (`<episodetitle>`). A plain `GET /season/<id>` is 404, and the slugs are truncated, so the page's own list is the authority | Watch page → `parseWatchServers` (every `data-watch`) → `edn_player` (the player page needs the site `Referer`; `const videoUrl` → MP4), the govid chain, the uqload rewrite or a packed `links` block. The old `<btn data-url>` server markup is gone |
| **Mycima** | Per-episode pages, plus the same `data-season` + `Single/Episodes.php` path as Wecima when the search returned no exact episode page. **Every page request carries `Referer: {base}/`**: the host answers `403 cf-mitigated` to a bare request and to a foreign referer | Watch page → `parseWatchServers` → `edn_player` (`const videoUrl`), or `govid.live/play/…` → `parseGovidIframe` → `parseGovidHex` (`const Mohix`, hex → `.m3u8` that only answers with `Referer: <the /e/ embed>`), the uqload `/e/<id>` → `/embed-<id>.html` rewrite, or a packed `links` block. `parseMycimaPlayer` reads `const videoUrl` only: a `findUrl` fallback once returned a placeholder video from a page that had none |
| **FaselHD** | A seasons page either links to its seasons (`window.location.href = '…/series/<name>-الموسم-…'`, read by `parseFaselSeasons`) or renders its episodes itself (`parseFaselDirectEpisodes`, season in the slug). The **season number comes from the slug**, never from the title block above the script, which belongs to the previous season and numbered every season one too high. Every seasons page the search offered for the same title is tried in turn, so a hub that only lists season 1 does not hide season 2 | Episode page → `parseFaselPlayerUrls` (`video_player?player_token=…`). The stream is **not** in the HTML: the resolver returns `kind: "webview"`, the renderer loads that page in the webview, reads `jwplayer().getPlaylistItem().file` (`extractJwFile` in `src/utils/arabicSourceFlow.js`) and plays it in the local player. The URL is IP- and time-bound |
| **Lodynet** (switched off) | Search results would be per-episode posts; the candidate must match the requested season and episode | Page → `parseLodynetServers` (base64 embeds in `PostData.ServersWatch`) → the `vinovo` server → the Vinovo chain (3.4). `ServersWatch` is now empty in the HTML and filled in by the site's own JavaScript behind a login check, and Vinovo is gone from the server list, so the source is switched off in the picker |
| **Shahid4u** | Card page → `parseShahidEpisodeList` (`<a href class="epss">`) reaches the requested episode even when the search returned another one → `parseShahidWatchLink` (the `btn watch` button) → watch page → `parseShahidWatchMeta` (key, CSRF token, resolve URL, servers, honeypot tokens) | Servers are tried in a preference order (`earnvids`, `fsdcmo`, `uqload`, `vinovo`, …), never a hard-coded one, and a `data-honeytoken` token is never used: `POST {resolveUrl}` JSON `{key, token, human_signal: null}` with `X-CSRF-TOKEN`, `X-Requested-With`, `X-FP-Event-ID`, `Origin`, `Referer` and the session cookie → `{ok, url}` → `/m/<hash>` → `parseShahidWrapper` (iframe) → `parsePackedStreams` (fastvid `links.hls4||hls3||hls2`), the uqload `POST /dl`, or the Vinovo chain. The result carries `Referer: <watch page>`: `hls3` (`master.txt`) answers 404 without it |

### 3.4 The shared Vinovo chain (Lodynet and Shahid4u)

1. `GET {origin}/e/{code}` with `Referer` → `parseVinovoEmbed` (meta token and
   the `data-base` CDN host).
2. `POST {origin}/api/file/url/{code}` form `recaptcha=&token=<meta token>` with
   `Origin`, `Referer`, `X-Requested-With` and the cookies of that page →
   `parseVinovoToken`.
3. Stream: `{data-base}/stream/{token}` as MP4. The CDN rejects requests without
   a `User-Agent`, so one is sent. Tokens last about six hours.

### 3.5 Shared app-owned player (Arabic and native EmbedWave)

`src/ipc/arabicPlayer.js` starts a local HTTP server on `127.0.0.1` with a
per-session token and serves:

- `/player?t=<token>` — the shared page (`src/ipc/playerPage.js`) with
  `hls.js`, one `<video>` and every subtitle track the source ships. Its
  app-owned controls use the default red accent: play/pause, seek with buffered
  progress, volume, the elapsed and total time, fullscreen, a subtitle menu
  (each track, Off, text size) and a quality button in the same bar; both menus
  open upwards over the picture.
- `/proxy?t=<token>&url=<encoded>` — every media request, with exactly the
  headers the provider needs, the redirect policy it requires (AlooyTV: none)
  and the media type the resolver declared (AlooyTV: `video/mp4`);
- `/hls.js?t=<token>` — the bundled player library.

The player shows a startup overlay until media can play, a smaller spinner if
playback buffers, and an error with a retry that reloads the current player
page. This makes waits visible but does not make a slow stream faster.

Hardening: loopback only, `Host` check, an SSRF guard on every proxied target,
and a strict CSP with a nonce. The server reports media-origin rejection. The
Arabic flow can re-resolve an expired stream; native EmbedWave does not start
another sweep.

### 3.6 What these sources do not offer

- **No separate subtitle tracks** on most of them (Arabic is burned in or the
  item is dubbed). Where a source does ship tracks — Wecima's okstream embed,
  Vinovo's on-demand `.srt`/`.vtt`, the HiAnime embed's list — they are passed
  to the player page as real tracks and listed in the app's subtitle panel
  under "tracks from this server". They are timed for that exact file, so they
  are the only subtitles that are in sync by construction. The same panel reads
  the tracks of a provider's own webview player (text tracks, hls.js and JW
  Player captions) and can switch them, including turning them off.
- **No downloads**: their streams never pass through the `.m3u8` interceptor, so
  the download button is hidden for the group.
- **No in-provider server picker** in the app: the app picks the server it knows
  how to extract (for example Wecima's `okstream.online`, Shahid4u's `vinovo`).

### 3.7 The HTTP layer

`src/ipc/arabicHttp.js`: plain Node `http`/`https` with a browser User-Agent,
`Accept-Encoding: identity`, keep-alive agents, a cookie jar shared across one
resolve run (per host), a 20 s timeout, a 6 MB response cap (16 MB for a sitemap
file), a header-only mode (`discardBody`) for the domain and health probes, and
an SSRF guard that resolves the host and refuses private or loopback addresses.
Header values with non-ASCII characters (Arabic slugs in `Referer` / `Origin`)
are percent-encoded. Redirects are followed unless a provider forbids it, and a
non-2xx answer from `getText` carries its status so the caller can tell a host
failure from a missing post.

---

## 4. What the app never does

- It never searches a global source by title: those are addressed by ID.
- For global web embeds (§1.4), the provider resolves the stream. The app
  reads playback state and captures `.m3u8` / `.vtt` requests as they pass;
  native EmbedWave instead uses its own catalog resolver (§1.6). Neither
  mechanism is used for IPTV (§6).
- It never caches a stream URL for the title-resolved sources: tokens expire
  (about 24 h on downet/dl365s, about 6 h on Vinovo, per request and IP-bound on
  FaselHD), so every play resolves again. What it does cache is Akwam's title
  index and each provider's last-known-good origin.
- It never follows AlooyTV's MP4 redirect, never sends a `Referer` to
  `okstream.online`, and never uses a honeypot token on Shahid4u.
- It never swaps the source behind the user's back, and never plays a season
  block that names a different season than the one requested.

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
| Source health, mirrors, availability | `src/ipc/sourceHealth.js`, `src/utils/sourceHealth.js`, `src/utils/sourceHealthState.mjs` |
| Native EmbedWave resolver and picker | `src/ipc/embedwave.js`, `src/utils/arabicSourceFlow.js`, `src/components/EmbedwaveSourcePicker.jsx`, `src/utils/embedwaveSort.mjs`, `src/utils/sourceServerStore.js` |
| Shared local player | `src/ipc/arabicPlayer.js`, `src/ipc/playerPage.js` |
| Arabic tier | `src/ipc/arabicSources.js`, `arabicDomains.js`, `arabicCache.js`, `arabicHttp.js`, `arabicTitle.js`, `arabicMatch.js`, `arabicParsers.js`, `arabicHtml.js`, `arabicPlayer.js`, `src/utils/arabicSourceFlow.js`, `src/components/ArabicSourcePicker.jsx`, `src/components/ArabicSourceLoader.jsx` |
| IPTV directory and player | `src/pages/IPTVPage.jsx`, `src/components/LiveTvPlayer.jsx`, `src/ipc/iptv.js`, `src/ipc/iptvCatalog.js`, `src/ipc/iptvGuest.js`, `src/utils/iptvDirectory.mjs`, `src/utils/usePlayerFullscreen.js` |
| The viewer's own IPTV playlists | `src/ipc/iptvCustom.js` (M3U parsing, storage, playback) |
| Historical endpoint evidence | `docs/SOURCES_AUDIT_REPORT.md` (2026-12-10), `docs/EMBEDWAVE_NXHSA_PLAN.md` (2026-12-11), `docs/ARABIC_SOURCES_REPORT.md` (2026-12-03, superseded where the audit found drift) |

---

## 6. IPTV (separate route)

- **Catalog and playback.** The app calls only NgoLiveTV's public directory
  endpoints, `GET /api/sources` and `GET /api/channels?source=<id>`, at
  `tv.nontongo.win`. It opens the provider-supplied official `/embed/channel/:n`
  URL (including its `source` parameter when present) in an isolated,
  sandboxed, in-memory guest. This guest is separate from `persist:player`:
  no media capture or response-header rewriting. The app does not extract
  protected playback tokens, fetch raw playlists, or accept arbitrary playlist
  URLs or generic IPTV API credentials.
- **Guide.** Select a source by category or country, then filter by channel
  category or country, name search, playback status and audio language. Missing
  language tags are enriched only when public IPTV-org channel/feed name and
  country metadata match unambiguously. Conflicting or missing matches stay
  **Unknown**; the app does not infer language from the country or inspect media
  tracks. A metadata tag is not a guarantee about a feed's current audio.
- **Playback status.** Recently played channels rank ahead of untested ones
  only after the visible player clock advances repeatedly without seeking. A
  catalog entry or loaded embed is not proof of playback. These local results
  expire and do not indicate provider uptime. There are no background playback
  probes; choosing another channel, stopping, or leaving the route destroys
  the old guest. Geo-restrictions, limited schedules and feed failures still
  apply.
- **Favourites.** Any channel can be starred. The favourites list keeps its own
  copy of the row, so it spans every playlist and answers the same filters
  (search, language, category, country, playback status) as the guide.
- **Skip shortcuts on every player.** `src/utils/skipControls.js` holds the
  guest-side script (an on-screen −15 s / +15 s pair and Space / ← / →) that
  the series and film pages inject into **every** source, and that the Live TV
  monitor injects into a broadcaster's player. The app's own player page
  already answers those keys, so it is never injected twice. The host also
  forwards the keys while the guest is not the focused frame, so the shortcuts
  work after a click on the app's own UI.
- **The viewer's own playlists.** A third list next to the guide and the
  favourites: an M3U URL or a file the viewer picks in the app's own dialog.
  `src/ipc/iptvCustom.js` parses `#EXTINF` (`tvg-name`, `tvg-logo`,
  `tvg-language`, `tvg-country`, `group-title`), `#EXTGRP` and `#EXTVLCOPT`
  headers into the same row shape, so the guide, its filters, the language
  lookup and the favourites list work on them unchanged. Playback is the app's
  own player page: the renderer asks for a channel by `playlistId` + `key` and
  the main process resolves the stream from the stored playlist, so no stream
  URL ever crosses the renderer boundary; only `http(s)` is accepted, and a
  LAN or loopback address is allowed because the playlist is the viewer's own.
  HLS is detected from the URL, the content type or the first bytes. Its guest
  is attached blank and pointed at the player page once it exists: the webview
  guard refuses `127.0.0.1` as an attach-time `src`, and changing the attribute
  on a guest that is not attached yet fails with `ERR_FAILED`. This is
  the viewer's own content, so the public-guide rules above (no arbitrary
  playlist passthrough for the NgoLiveTV catalog) do not apply to it.
- **Subtitle delivery.** The `/proxy` route treats a subtitle as data, not as
  the stream: it drops the stream's headers, always follows the OpenSubtitles
  redirect even when the stream itself must not be redirected, never raises the
  expiry handler, buffers the file (≤2 MB) and answers it as WebVTT, so an SRT
  from any provider renders in the page's track list. An isolated hidden-window Electron run played one public documentary
  embed through the same guest policy (`readyState 4`, unpaused, matching name
  plate); the assembled app UI and other channels were not part of that run.
