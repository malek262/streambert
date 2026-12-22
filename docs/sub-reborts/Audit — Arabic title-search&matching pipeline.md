# Audit — Arabic title-search & matching pipeline (`feat/player-sources`)

**Scope:** read-only. No file was modified. Verified claims were executed against the real modules with `node -e` (pure modules only); everything else is quoted from source.

**Symptom mechanics (confirmed):** every resolver failure path returns `{ok:false}` or `null`, and the renderer turns that into a silent source switch — `MoviePage.jsx:560-570` / `TVPage.jsx:913-923` call `getNextSourceId()` and `setPlayerSource(next)`. So "nothing shows up / it picks another server at random" is the *default* presentation of every defect below; the user cannot distinguish "title not on the site" from "resolver bug".

---

## CRITICAL — titles that exist on the site can never resolve

### C1. The Arabic title is never used as a query — foreign titles are unresolvable by construction

**File:** `src/ipc/arabicMatch.js:25-42` + `src/pages/MoviePage.jsx:575-587`, `src/pages/TVPage.jsx:928-940`

```js
function buildQueryTitles({ title, originalTitle, year } = {}) {
  const base = [];
  const push = (value) => { … };
  push(originalTitle);
  push(title);
  const out = [...base];
  if (year) { for (const text of base) { … out.push(`${text} ${year}`); } }
  return out;
}
```

Renderer payload (the only fields that exist):
```jsx
title,                                   // d.title || d.name   (MoviePage.jsx:322)
originalTitle: d.original_title || null, // TVPage: d.original_name
year: year || null,
```

TMDB details fetch: `MoviePage.jsx:402` / `TVPage.jsx:662` → `append_to_response=videos,images`. **No `alternative_titles`, no `translations`, no `language=ar` request anywhere in `src/`** (grepped). TMDB language defaults to `en-US` (`src/utils/api.js:19-31`).

**Failure scenario:** Turkish series *Kuruluş Osman* → `original_name` = `"Kuruluş Osman"`, localised `name` = English. Queries = `["Kuruluş Osman", "Kuruluş Osman 2019"]`. The provider indexes it as **"المؤسس عثمان"**. Executed:

```
scoreCandidate("Kuruluş Osman", {title:"مسلسل المؤسس عثمان"}, {type:"tv",season:1,episode:1})
  → { score: 0, rejected: undefined }        // tokenDice 0, bigram 0
scoreCandidate("Interstellar", {title:"بين النجوم"}, {type:"movie"}) → score 0
scoreCandidate("بين النجوم",   {title:"فيلم بين النجوم"}, …)       → score 1.18
```

A score of 0 never enters `ranked` (`arabicMatch.js:156`), so `pickBestCandidate` returns `reason:"no-match"` → resolver returns `null` → failover. Same for Indian films, anime, and any English-titled documentary. **This is the single largest cause of the reported symptom** and it is type-independent, matching "movies, series and documentaries all fail, regardless of type".

**Fix:** fetch the Arabic name and add it as a *first* query.
```js
// MoviePage.jsx:402 / TVPage.jsx:662
`/movie/${item.id}?append_to_response=videos,images,alternative_titles,translations`
// then
arabicTitle: d.alternative_titles?.titles?.find(t => t.iso_3166_1 === "SA" || t.iso_3166_1 === "EG")?.title
          ?? d.translations?.translations?.find(t => t.iso_639_1 === "ar")?.data?.title
```
```js
function buildQueryTitles({ title, originalTitle, arabicTitle, year } = {}) {
  const base = [];
  const push = (v) => { const t = String(v ?? "").trim(); if (t && !base.includes(t)) base.push(t); };
  push(arabicTitle);      // provider indexes the Arabic name
  push(originalTitle);
  push(title);
  …
}
```
and pass `arabicTitle` through the IPC handler (`arabicSources.js:1379-1410`).

---

### C2. `searchAll` stops at the first query that returns *any* hit — and four parsers return page chrome on a zero-result page

**File:** `src/ipc/arabicSources.js:220-227`

```js
async function searchAll(queries, search) {
  for (const query of queries) {
    const hits = await search(query);
    log(`search "${query}" → ${hits ? hits.length : 0} hits`);
    if (hits && hits.length) return hits;      // ← first non-empty wins, forever
  }
  return [];
}
```

Zero-result detection exists for **one** provider only — `arabicSources.js:762` (`/mycima-live-search-empty/`). The other parsers return whatever anchors the page renders:

| parser | filter | chrome that survives |
|---|---|---|
| `parseMycimaSearch` (`arabicParsers.js:265-274`) | *none* — every `<a>` with an http href | nav, categories, pagination |
| `parseShahidSearch` (`:606-617`) | `/(film\|series\|show\|episode)/` | `/series/` listing links in nav/footer |
| `parseFaselSearch` (`:501-515`) | `/(movies\|episodes\|seasons\|series)/` | category links |
| `parseAkwamSearch` (`:157-175`) | `/(series\|movie)/(\d+)/` | "latest added" cards |
| `parseAlooySearch` (`:300-311`) | `/watch/[a-z0-9]+\.html` | sidebar "latest episodes" |

**Failure scenario:** *Interstellar* on Akwam. Query 1 `"Interstellar"` returns the search page's "أحدث الإضافات" cards → `hits.length > 0` → `searchAll` returns them and **never tries `"بين النجوم"`**. All junk cards score 0 → `no-match` → `null` → failover, even though the title is on the site.

**Fix:** merge, and require a *qualifying* hit before accepting a query.
```js
async function searchAll(queries, search, { accept, limit = 3 } = {}) {
  const merged = [];
  for (const query of queries) {
    let hits = [];
    try { hits = (await search(query)) || []; } catch (e) { log(`search "${query}" failed: ${e?.message}`); continue; }
    merged.push(...hits);
    if (accept && hits.some(accept)) break;      // stop only on a candidate that clears the bar
    if (merged.length >= limit * 48) break;
  }
  return merged;
}
```
with `accept = (c) => mods.scoreCandidate(queries[0], c, opts).score >= mods.MATCH_THRESHOLD` (or the best across queries). Keep `dedupeCandidates` after the merge.

---

### C3. Titles whose normalised form is empty are hard-rejected — every "year" title is unresolvable

**File:** `src/ipc/arabicTitle.js:197` + `src/ipc/arabicMatch.js:75`

```js
s = s.replace(/\b(?:19|20)[0-9]{2}\b/g, " ");      // arabicTitle.js:197
…
if (!q || !parts.base) return { score: 0, parts, rejected: "empty" };   // arabicMatch.js:75
```

Executed:
```
"1917" → query norm ""  | card "فيلم 1917" → base "" | rejected: "empty"
"2012" → ""   "1984" → ""   "2046" → ""     ("300" survives → "300")
```

**Failure scenario:** the film **1917** (also *2012*, *1984*, *2046*, *1918*, and any card whose title is only noise words + a year). Both the query and every candidate base normalise to `""`, so `scoreCandidate` hard-rejects **every** candidate on **all eight providers** — the title can never resolve no matter what the site returns.

**Fix:** do not strip a year token when it is the entire remaining title.
```js
const before = s;
s = s.replace(/\b(?:19|20)[0-9]{2}\b/g, " ");
if (!s.trim() && before.trim()) s = before;      // "1917" must stay matchable
```
and in `scoreCandidate`, fall back to the raw trimmed strings when both normalise to empty rather than returning `rejected:"empty"`.

---

### C4. Shahid4u `resolveUrl` is used raw — a root-relative value throws and poisons the domain

**File:** `src/ipc/arabicSources.js:1056-1069` (vs the correct handling at `:1078`)

```js
const resolveRes = await postJson(
  meta.resolveUrl,                       // ← "https://shahied-4u.net/watch/resolve" or "/watch/resolve"
  { key: meta.key, token: server.resolve_token, human_signal: null }, …
);
…
const wrapperHtml = await getText(`${base}${payload.url}`, { … });   // ← here the base IS joined
```

`postJson` → `request()` → `assertPublicUrl()` → `new URL("/watch/resolve")` throws → `Error("Invalid url")`.

`docs/ARABIC_SOURCES_REPORT.md:1.8` documents the live page as `const resolveUrl = "/watch/resolve";` (root-relative). The only test fixture (`test/arabic-parsers.test.mjs`) uses an **absolute** value, so this path is untested.

**Failure scenario:** any Shahid4u title. `Invalid url` is thrown *inside* `withBase`'s try → the domain is marked dead for 10 minutes (`_deadBase`, `DEAD_TTL`) → rethrown → `{ok:false, error:"Invalid url"}` → failover. Every subsequent Shahid4u resolve for 10 minutes returns `null` (`withBase` returns `null` when all bases are dead) → "nothing shows up" for unrelated titles too.

**Fix:** `const resolveUrl = mods.absoluteUrl(base, meta.resolveUrl);` and use it in `postJson`.

---

### C5. `withBase` marks a whole domain dead on *any* throw from anywhere in the resolver

**File:** `src/ipc/arabicSources.js:75-94`

```js
for (const base of order) {
  if (isDead(sourceId, base)) continue;
  try {
    const result = await fn(base);            // ← fn is the ENTIRE resolver
    _liveBase.set(sourceId, base);
    return result;
  } catch (error) {
    lastError = error;
    _deadBase.set(`${sourceId}|${base}`, Date.now() + DEAD_TTL);   // 10 min
  }
}
if (lastError) throw lastError;
return null;
```

The `try` wraps search, match, episode navigation, **and third-party CDN calls** (`getText(okstream.url)`, `resolveVinovo`, `getText(playerUrl)`).

**Failure scenario:** one stale Cinemana post returns 404 from `getText(entry.url)` (`arabicHttp.js:251-253` throws `HTTP 404 from …`). `cinamana.online` is now dead for 10 minutes; the next title the user plays resolves to `null` from `withBase` (all bases dead, `lastError === null`) → `"No playable stream found"` → failover. One bad post breaks the whole provider for every title — exactly "all fail, regardless of type".

**Fix:** only poison the domain for failures that indicate the *domain* is unusable (search/root request, DNS/TLS/timeout, 5xx), and never for downstream page/CDN errors:
```js
class DomainError extends Error {}          // thrown only by the search/homepage step
…
} catch (error) {
  if (error instanceof DomainError) _deadBase.set(`${sourceId}|${base}`, Date.now() + DEAD_TTL);
  else throw error;                          // do not poison; let the caller fail this title only
}
```

---

## HIGH — correct candidates are filtered out, or a provider's own index is never used

### H1. Only page 1 is ever fetched — episodes past the first page are unreachable

**Files:** `arabicSources.js:347` (Cinemana `page: "1"`), `:506` (Akwam series page), `:707`/`:894` (Wecima/FaselHD season pages), `:317-334` (Cinemana fallback loop is capped at 3 pages)

```js
{ action: "typesense_search", q: query, page: "1" },      // :347 — hardcoded
…
const seriesHtml = await getText(entry.url, { jar: ctx.jar });   // :506 — one page
const episodes = mods.parseAkwamEpisodes(seriesHtml, base);
const wanted = episodes.find((e) => e.number === episode);
if (!wanted) { … return null; }                             // :509-513
```

`docs/ARABIC_SOURCES_REPORT.md:1.2`: *"GET /series/<id>/<slug> — **30 episodes**, slug has الموسم-\<ordinal\>"* and *"`&page=2` pagination"*.

**Failure scenario:** a 60-episode Arabic series on Akwam; user asks for **episode 45**. `parseAkwamEpisodes` returns episodes 1-30 → `wanted` undefined → `return null` → failover. Same on Wecima/FaselHD season pages, and on Cinemana search (`page` is hardcoded to `"1"` for the candidate search, so the picked entry may not even be in the right season).

**Fix:** follow the provider's own pagination before giving up:
```js
const episodes = [];
for (let page = 1; page <= 12; page++) {
  const html = await getText(page === 1 ? entry.url : `${entry.url}?page=${page}`, { jar: ctx.jar });
  const batch = mods.parseAkwamEpisodes(html, base);
  if (!batch.length) break;
  episodes.push(...batch);
  const wanted = episodes.find((e) => e.number === episode);
  if (wanted) break;
}
```
and make `page` a parameter of the Cinemana `search()` closure.

---

### H2. Per-episode providers have no series-index fallback — a miss in the search results is fatal

**Files:** `arabicSources.js:786-802` (Mycima), `:961-964` (Lodynet), `:1020-1023` (Shahid4u), `:213-218` (`matchesEpisode`)

```js
function matchesEpisode(entry, season, episode, mods) {
  const parts = mods.parseTitleParts(entry?.title ?? "", entry?.url ?? null);
  if (parts.episode == null || Number(parts.episode) !== Number(episode)) return false;
  …
}
…
if (type === "tv" && !matchesEpisode(entry, season, episode, mods)) {
  log(`shahid4u: "${entry.title}" is not S${season}E${episode}`);
  return null;                                   // ← no fallback at all
}
```

`arabicParsers.js` exports episode-list parsers for **Cinemana, Akwam, AlooyTV, Wecima, FaselHD only**. There is no `parseShahidEpisodes` / `parseMycimaEpisodes` / `parseLodynetEpisodes`, and `listArabicEpisodes` returns `Episode listing not supported for …` for those three (`:1355`).

**Failure scenarios:**
* **Shahid4u** — search returns the series' `/series/<slug>` card plus a handful of `/episode/` cards. The user asks for S2E7; no card matches. `scoreCandidate` ranks the `/series/` card, `matchesEpisode` rejects it (`parts.episode === null`) → `null`. The provider *has* a series page with the full episode list; the code never opens it.
* **Mycima** — the report states *"No series landing page … search returns per-episode pages"*, so the requested episode must be in the search fragment. There is no pagination and no episode-qualified query (`buildQueryTitles` never emits `"<title> حلقة <N>"`), so any episode outside the returned fragment is unreachable.

**Fix:** (a) add `parseShahidEpisodes`/`parseMycimaEpisodes` (anchor scrape on the series page) and, when no candidate satisfies `matchesEpisode`, fetch the best same-base **series** candidate and re-derive the episode from its own list; (b) add episode/season-qualified query variants for per-episode providers:
```js
if (type === "tv") for (const t of base) {
  out.push(`${t} الموسم ${season} الحلقة ${episode}`, `${t} حلقة ${episode}`);
}
```

---

### H3. Absolute episode numbering and URL-only season markers cause hard rejects

**File:** `src/ipc/arabicMatch.js:83-98`, `src/ipc/arabicSources.js:213-218`, `src/ipc/arabicTitle.js:340-406`

```js
if (season != null && parts.season != null && Number(parts.season) !== Number(season))
  return { score: 0, parts, rejected: "season" };
if (episode != null && parts.episode != null && Number(parts.episode) !== Number(episode))
  return { score: 0, parts, rejected: "episode" };
```

Executed against realistic shapes:
```
"مسلسل المؤسس عثمان الحلقة 11" + {season:2, episode:1} → rejected: "episode"
"Game of Thrones" + url ".../game-of-thrones-s02" + {season:1} → rejected: "season"
"/series/1234/slug-الموسم-التاسع"                       → season 9   (correct)
"/episodes/slug-الحلقة-4"                               → episode 4  (correct)
"watch=2227546"                                         → season/episode null (correct)
```

**Failure scenarios:**
1. **Absolute numbering.** A site that numbers continuously across seasons (S1 = 1-10, S2 = 11-20) labels TMDB S2E1 as "الحلقة 11". Request S2E1 → `parts.episode = 11 ≠ 1` → hard reject in *both* `scoreCandidate` and `matchesEpisode` → `null`. The correct page was found and thrown away.
2. **Season in the URL only, with a different value in the title.** `parseTitleParts` prefers the title (`arabicTitle.js:430-432`): a card titled "الموسم 2" whose slug says `الموسم-الثالث` is treated as season 2 → hard reject for a season-3 request. There is no reconciliation.
3. **A provider's slug containing an id that looks like a marker.** `parseTitleParts` runs `parseSeasonLabel`/`parseEpisodeNumber` over `slugToText(entireUrl)`; anything delimited by space/`-`/`_` that matches `e\d{1,3}` / `s\d{1,2}` / `ep N` is taken as a marker. Verified safe for `?ep=5`, `?s=2`, `/e/12345/`, `e1080` — but **not** for a slug token such as `-e4` or `-s02`, and a site that writes `/s02/` (slash-delimited) is *not* parsed at all.

**Fix:** treat the contradiction as a *soft* signal, not a hard reject, and reconcile:
```js
// scoreCandidate: instead of rejecting, penalise and record the conflict
if (episode != null && parts.episode != null && Number(parts.episode) !== Number(episode)) {
  if (parts.season != null && Number(parts.season) === Number(season)) score -= 0.25;  // absolute numbering
  else return { score: 0, parts, rejected: "episode" };
}
```
and in `matchesEpisode`, accept `parts.episode === episode` **or** a candidate whose series page resolves the requested episode (i.e. only enforce when the provider has no index).

---

### H4. Movie/series mismatch is decided from title *words* only — the provider's own `kind` is ignored

**File:** `src/ipc/arabicMatch.js:77-82` + `src/ipc/arabicTitle.js:435-436`

```js
const isMovie  = /(^|\s)فيلم(\s|$)/.test(raw) || /\bmovie\b/.test(lowered);
const isSeries = /(^|\s)(مسلسل|انمي|انيميشن)(\s|$)/.test(raw);
…
if (type === "movie" && (parts.isMovie === false || parts.episode != null)) return {…rejected:"type"};
if (type === "tv"    && parts.isMovie === true)                        return {…rejected:"type"};
```

Executed:
```
{type:"movie"} vs card "مسلسل باب الحارة"  → rejected: "type"
{type:"tv"}    vs card "فيلم باب الحارة"   → rejected: "type"
{type:"movie"} vs card "فيلم الجزيرة" + url "…/فيلم-الجزيرة-الحلقة-2" → rejected: "type"
```

**Failure scenarios:**
* A documentary/TV-movie card the site labels **"مسلسل"** → hard-rejected for a movie request even though it is the only correct hit.
* A movie card whose slug carries an episode-like marker (`-الحلقة-2`, or an `e<n>` token) → `parts.episode != null` → hard-rejected.
* **Akwam exposes the truth in the URL** (`parseAkwamSearch` sets `kind: "movie"|"series"`, `arabicParsers.js:169`) and `resolveAkwam` even filters on it (`:474-477`) — but `scoreCandidate` never sees `kind`, so the matcher decides from words alone.

**Fix:** pass the provider `kind` into the scorer and let it override the word heuristic:
```js
const kind = candidate?.kind === "movie" ? "movie"
           : candidate?.kind === "series" || candidate?.kind === "seasons" ? "tv" : null;
const isMovie  = kind ? kind === "movie" : /(^|\s)فيلم(\s|$)/.test(raw) || /\bmovie\b/.test(lowered);
const isSeries = kind ? kind === "tv"    : /(^|\s)(مسلسل|انمي|انيميشن)(\s|$)/.test(raw);
```
and drop the `parts.episode != null` clause for movies unless `kind === "series"`.

---

### H5. The disambiguation picker round-trip drops `kind` and `season` — picking a title can make resolution impossible

**Files:** `arabicSources.js:132-155` (`toPickerList`), `:1398-1406` (IPC sanitiser), `:878-885` (FaselHD), `:494-503` (Akwam)

```js
kind: parts?.isMovie === true ? "movie" : parts?.isMovie === false ? "tv" : null,   // :149
…
candidate: { url: asString(args.candidate.url, 2048),
             title: asString(args.candidate.title, 300),
             id: asString(args.candidate.id, 40) || null,
             kind: asString(args.candidate.kind, 20) || null },                      // :1398-1406
```

`toPickerList` never emits `season`, and its `kind` is `"movie"|"tv"|null` — **never** the provider's `"seasons"|"episodes"|"series"`.

```js
// resolveFaselhd:878-885
const seasonsEntry = entry.kind === "seasons" ? entry
  : all.find((c) => c.kind === "seasons" && mods.parseTitleParts(c.title).base === entryBase);
if (!seasonsEntry) return null;          // ← after a pick, all === [args.candidate], kind === "tv"
```
```js
// resolveAkwam:494
if (entry.season != null && entry.season !== season) { … }   // entry.season is undefined after a pick
```

**Failure scenario:** the picker appears (ambiguous match); the user picks the correct title. `resolveFaselhd` receives `kind:"tv"` → `seasonsEntry` undefined → `return null` → `ok:false` → **the app silently switches to another server**. On Akwam the season remap is skipped, so the wrong season's episode list is fetched and the episode is not found → same outcome. This is precisely "it picks another server at random".

**Fix:** carry the fields the resolvers branch on:
```js
// toPickerList
season: parts?.season ?? null,
providerKind: candidate.kind ?? null,     // "seasons" | "episodes" | "series" | "movie"
```
```js
// IPC
season: asPosInt(args.candidate.season, null),
kind: asString(args.candidate.providerKind ?? args.candidate.kind, 20) || null,
```

---

### H6. `parseEpisodeNumber` cannot parse a bare number — a numeric episode grid yields an empty list

**File:** `src/ipc/arabicTitle.js:377-406`, consumed by `arabicParsers.js:93-107, 178-192, 318-349, 400-415, 553-566`

Executed: `parseEpisodeNumber("EP 8") → 8`, `parseEpisodeNumber("Ep#1") → 1`, `parseEpisodeNumber("الحلقة 4") → 4`, **`parseEpisodeNumber("8") → null`**.

```js
// parseCinemanaEpisodeAnchors:101-104
const number = parseEpisodeNumber(cleanText(m[2])) ?? parseEpisodeNumber(slugToText(href));
if (!id || number == null) continue;        // ← the anchor is DROPPED
```

**Failure scenario:** a season grid rendered as `<a href="/watch=2227546/">5</a>` (bare number) produces `episodes[seasonId] = []`; `cinemanaFindEpisode` finds nothing, tries `load_more_episodes`, then the 3-page title search, then `return null` (`:335`) → failover. The same null-number entries silently defeat `episodes.find(e => e.number === episode)` in Akwam (`:509`), Wecima (`:709`), FaselHD (`:896`) and AlooyTV (`:630`).

**Fix:** accept a bare integer when the context is an episode list.
```js
function parseEpisodeNumber(text, { allowBare = false } = {}) {
  …
  if (allowBare) { const bare = norm.trim().match(/^(\d{1,4})$/); if (bare) return Number(bare[1]); }
  return null;
}
```
and call it with `{allowBare:true}` from the episode-list parsers only (never from `parseTitleParts`, where a bare number is a title).

---

### H7. `verifyStream` scores any 3xx as a dead stream — and AlooyTV disables redirect following

**File:** `src/ipc/arabicSources.js:1112-1146` + `:652`

```js
const followRedirects = result.followRedirects !== false;
…
const head = await request(result.url, { jar, headers, method: "HEAD", followRedirects, maxBytes: 4096 });
if (head.status === 200 || head.status === 206) return true;
if (head.status !== 403 && head.status !== 405 && head.status !== 501) return false;   // ← 301/302/307/308 → false
```
```js
// resolveAlooytv:646-653
return { kind: "mp4", url: source, headers, followRedirects: false, … };
```

`request()` with `followRedirects:false` returns the 3xx as-is (`arabicHttp.js:227-244`), so the ranged-GET fallback at `:1135` is **never reached** for a redirect. Any legitimate 301/302 (http→https upgrade, CDN hop) is scored dead, the stream is discarded, and an alternate is burned.

Two more false-negative paths in the same function:
* `assertPublicUrl` runs on **every** hop (`arabicHttp.js:214`). Cinemana's Nimble HLS host `fvideo6d.ddns.me` is a DDNS name; if it resolves to a private/loopback address, `assertPublicUrl` throws `Blocked address` → outer `catch` → `return false` (`:1180-1183`) → a perfectly good stream is discarded.
* An m3u8 master exceeding `maxBytes: 1000000` throws `response too large` → outer catch → `false` (the *variant* branch handles this at `:1174`, the master branch does not).

**Fix:**
```js
if ([301,302,303,307,308].includes(head.status)) return true;   // a redirect is a live origin
if (head.status !== 400 && head.status !== 403 && head.status !== 405 && head.status !== 501) return false;
```
and treat `Blocked address` / `too large` on the master as "unknown" (`true`) rather than "dead" — the player's own failure path already re-resolves on 401/403 (`arabicPlayer.js:266-275`).

---

## MEDIUM

### M1. AlooyTV and Lodynet search endpoints do not match the verified ones

`arabicSources.js:583` — `getText(\`${base}/?s=${encodeURIComponent(query)}\`)`; `docs/ARABIC_SOURCES_REPORT.md:1.4` and its implementation prompt specify **`GET /search?q=<query>`** (plus `/home/autocompleteajax`). With `?s=` the request most likely returns the homepage, whose sidebar `/watch/<id>.html` links satisfy `parseAlooySearch` → junk hits → C2 fires and the real endpoint is never used.

`arabicSources.js:926` — `wp-content/themes/Lodynet2020/Api/RequestSearch.php?value=`; the report verifies only **`GET /?s=<query>` (HTML)**. If that PHP endpoint 404s, `getJson` throws → C5 poisons `lodynet.watch` for 10 minutes.

**Fix:** use the verified endpoints (`${base}/search?q=`, `${base}/?s=`) and keep the current one as a fallback inside the same `search()` closure.

### M2. `select()` keeps candidates with no URL — the opposite of its own comment

`arabicSources.js:157-163`
```js
// Providers occasionally emit placeholder rows ("url": "null"); those can never be opened…
const pool = (candidates || []).filter((c) => !c?.url || /^https?:\/\//i.test(String(c.url)));
```
`!c?.url` is **true** for `url: null`, so those rows are *kept*. `parseCinemanaSearch` can emit them (`arabicParsers.js:47`, `url: doc.url || null`, filtered only on `id && title`). A null-URL candidate can be picked, and then `idFromCinemanaUrl(entry.url)` → `null` → `if (!postId) return null` (`:402`). `toPickerList`'s key falls back to `id`/`title`, so it can also appear in the picker as an unopenable row.

**Fix:** `const pool = (candidates||[]).filter((c) => typeof c?.url === "string" && /^https?:\/\//i.test(c.url));`

### M3. The "up to 3 alternates" retry can only ever try one

`arabicSources.js:1234-1256` + `:179-182`. On retry the resolver is called with `candidate: next`, so `all === [next]`, `select()` recomputes `ctx.alternates` from that single-candidate pool and filters out the picked URL → `[]` → `pickNextAlternate` returns `null` → `break`. `attempt >= 3` is unreachable. If the best candidate's stream is dead but candidate #2 is fine, only #2 is tried and #3 never is.

**Fix:** keep the original alternate list for the whole run (`const alternates = ctx.alternates.slice()` before the loop; do not overwrite it on retry).

### M4. Movie requests on Mycima are ambiguous by construction

`arabicSources.js:776` — `groupByBase: type === "tv"` → **false for movies**, while `parseMycimaSearch` returns *every* anchor in the fragment. Executed:
```
[{title:"فيلم الجزيرة", url:"…/watch/1/فيلم-الجزيرة"},
 {title:"فيلم الجزيرة", url:"…/watch/1/فيلم-الجزيرة?ref=home"}]
  → pickBestCandidate(…, {type:"movie"}) → ambiguous: true   (scores 1.180 / 1.180)
```
`dedupeCandidates` keys on the exact URL, so a tracking query string defeats it and the identical scores trip `AMBIGUOUS_DELTA`. The user gets a picker instead of playback.

**Fix:** set `groupByBase: true` unconditionally, and normalise the dedupe key (`url.split("?")[0]`).

### M5. `parseWecimaSeasons` / `parseFaselSeasons` depend on unverified markup

`arabicParsers.js:388` — `if (!anchor.href || !/SeasonsEpisodes/i.test(anchor.attrs)) continue;` requires a CSS class the report never mentions (it only says *"`الموسم 1` links"*). `arabicParsers.js:538` — `parseFaselSeasons` requires `window.location.href = '…/series/…'`; the report says *"`seasonDiv` links to `/series/<name>-الموسم-الأول`"*. If the live markup is an `href` rather than an `onclick`, `seasons` is `[]` → `if (!seasonLink) return null` (`:892`) → **every FaselHD TV resolve fails**. Both parsers are covered only by fixtures written by the same author as the parser.

**Fix:** accept both shapes, and fail loudly in tests against a captured live fixture:
```js
const re = /(?:window\.location\.href\s*=\s*|href\s*=\s*)['"]([^'"]*\/series\/[^'"]+)['"]/g;
```

### M6. `listArabicEpisodes` is registered but never called, and is broken for FaselHD

`arabicSources.js:1412` registers `list-arabic-episodes`; **no renderer file calls it** (grepped repo-wide). Inside it:
```js
const seasons = mods.parseFaselSeasons(html).slice(0, 12);      // :1340 — no `base` argument
…
episodes: mods.parseFaselEpisodes(seasonHtml)                     // :1347 — no `base`
```
`parseFaselSeasons(html, base)` has **no default** → `absoluteUrl(undefined, href)` returns the raw relative href → `getText(relative)` → `new URL()` throws → `{ok:false, error:"Invalid url"}`. `parseAkwamEpisodes(html)` (`:1292`) uses the hardcoded default `https://akwam.ss` even when the live base is `akwam.us`.

**Fix:** pass `base`/`url` to every parser call, or delete the handler.

### M7. Year penalty can push a correct match below the threshold

`arabicMatch.js:109-111` — `score += Number(parts.year) === Number(year) ? 0.18 : -0.4;`, with `extractYear` reading the **title only** (`arabicTitle.js:433`). A site that stamps the Arabic release year, or the *season's* year on a series card, applies −0.4 to an otherwise perfect match (1.18 → 0.78, still fine) — but a partial match (≈0.6) drops to 0.2 and is rejected. Also, `parts.year` is never read from the URL, so a card that only carries the year in its slug gets no bonus.

**Fix:** cap the penalty at −0.15 and skip it entirely when `type === "tv"` (series cards routinely carry the season year, not `first_air_date`).

### M8. Cinemana season lookup fails on "part" labels

`arabicSources.js:285` — `index.seasons.find((s) => s.number === season)`, where `number` comes from `parseSeasonLabel(label)` (`arabicParsers.js:122`). `parseSeasonLabel` handles `موسم N` / `الموسم التاسع` / `season N` / `S02`, but **not `الجزء الأول`** ("part"), which some series use for seasons. `number` is then `null`, `find` fails, and the code falls through to the 3-page title search (`:317-334`) which parses episode markers from titles only (no URL) — usually `null`.

**Fix:** add `الجزء` to the season-label vocabulary, and when exactly one season block exists, use it (`index.seasons.length === 1`) the way `resolveAlooytv:624` already does.

---

## LOW / hygiene

| # | File:line | Issue |
|---|---|---|
| L1 | `arabicSources.js:635` | `pageUrl = mods.absoluteUrl(base, wanted.url)` resolves a relative `?key=…` href against the **site root**, not the watch page. The correct form is used at `:1315` (`absoluteUrl(url, e.url)`). Absolute hrefs (as in the test fixture) work; relative ones would silently load the homepage. Use `absoluteUrl(pageUrl, wanted.url)`. |
| L2 | `arabicSources.js:293-311` | `load_more_episodes` loops 6 times assuming `page` increments linearly and that the endpoint honours it; if it repeats a page the loop burns 6 requests and gives up. |
| L3 | `arabicSources.js:129-130` | `JUNK_TITLES` covers 14 literal strings only; a provider's decorative anchors in another wording reach the picker. |
| L4 | `arabicSources.js:62,84` | `_liveBase` pins a mirror for the process lifetime with no re-validation, so a mirror that starts returning junk is never re-probed. |
| L5 | `arabicMatch.js:141-155` | `pickBestCandidate` re-scores every candidate against every query with no memoisation; with `parseMycimaSearch` returning every anchor on the page this is O(candidates × queries × title length). Bounded in practice, but `dedupeCandidates` should run before scoring (it currently runs before `select` — fine) and `parseMycimaSearch` should filter to `/watch/` hrefs. |
| L6 | `arabicParsers.js:265-274` | `parseMycimaSearch` has no path filter at all — it is the only search parser that does not restrict to content URLs. |
| L7 | `arabicSources.js:1340-1352` | `listArabicEpisodes` caps seasons at 12 with `.slice(0, 12)` and no indication that the list was truncated. |
| L8 | tests | `test/arabic-match.test.mjs`, `arabic-title.test.mjs`, `arabic-parsers.test.mjs` cover the pure modules only. **No test exercises `searchAll`, `withBase`, `select`, `pickNextAlternate`, `matchesEpisode`, `verifyStream`, or any resolver** — which is why C2, C4, C5, H5, H7 and M3 shipped. |

---

## Ranked impact on the reported symptom

| Rank | Finding | Why it dominates |
|---|---|---|
| 1 | **C1** — Arabic title never queried | Every foreign (English/Turkish/Indian) title fails on every provider, for every type. Matches "movies, series and documentaries all fail". |
| 2 | **C2** — `searchAll` first-hit-wins | Even after C1 is fixed, the Arabic query is skipped whenever the English query returns page chrome. |
| 3 | **C5** — domain poisoning | One transient error makes a whole provider return "no stream" for 10 minutes, for unrelated titles. |
| 4 | **H1** — page 1 only | Any episode past the provider's first page is unreachable (Akwam: past 30). |
| 5 | **H2** — no series-index fallback | Shahid4u/Mycima/Lodynet return `null` whenever the episode is not in the search fragment. |
| 6 | **H5** — picker drops `kind`/`season` | Picking the right title makes FaselHD/Akwam fail → silent source switch. |
| 7 | **C3** — year-only titles | 1917 / 2012 / 1984 / 2046 are unresolvable on all providers. |
| 8 | **C4** — Shahid4u `resolveUrl` | Provider-wide failure + domain poisoning, if the live value is root-relative as documented. |
| 9 | **H3 / H4** — hard rejects | Correct candidates discarded on absolute numbering, URL-only seasons, and word-based movie/series inference. |
| 10 | **H7** — `verifyStream` 3xx | Good streams scored dead; AlooyTV is the exposed case. |
| 11 | **H6 / M1 / M5 / M2 / M3 / M4** | Provider-specific breakage and dead retry paths. |

**Verdict: BLOCK.** C1 alone makes the tier unable to resolve any non-Arabic title; C2, C5 and H5 turn every other defect into a silent switch to a different server, which is exactly what the user reported.