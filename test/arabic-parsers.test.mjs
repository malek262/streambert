import assert from "node:assert/strict";
import test from "node:test";
import {
  parseAkwamContentUrl,
  parseAkwamEpisodes,
  parseAkwamSearch,
  parseAkwamWatchLinks,
  parseAlooySearch,
  parseAlooyWatch,
  parseCinemanaEpisodeAnchors,
  parseCinemanaSearch,
  parseCinemanaSeasons,
  parseCinemanaServer,
  parseFaselEpisodes,
  parseFaselPlayerUrls,
  parseFaselSearch,
  parseFaselSeasons,
  parseLodynetSearch,
  parseLodynetServers,
  parseMycimaEndpoint,
  parseMycimaPlayer,
  parseMycimaSearch,
  parseMycimaWatch,
  parseOkstreamEmbed,
  parseShahidSearch,
  parseShahidWatchLink,
  parseShahidWatchMeta,
  parseShahidWrapper,
  parseVinovoCode,
  parseVinovoEmbed,
  parseVinovoToken,
  parseWecimaEpisodes,
  parseWecimaSearch,
  parseWecimaSeasons,
  parseWecimaServers,
  unpackDeanEdwards,
} from "../src/utils/arabicParsers.mjs";

// ── Cinemana ────────────────────────────────────────────────────────────────

test("parses Cinemana Typesense search hits", () => {
  const body = JSON.stringify({
    found: 2,
    hits: [
      {
        document: {
          created_at: 1682166635,
          id: "2483370",
          image: "https://cinamana.online/wp-content/uploads/x.jpg",
          title: "باب الحارة الموسم الثالث عشر الحلقة 31",
          url: "https://cinamana.online/watch=2483370/",
        },
      },
      { document: { id: "1", title: "" } },
    ],
  });
  const items = parseCinemanaSearch(body);
  assert.equal(items.length, 1);
  assert.equal(items[0].id, "2483370");
  assert.equal(items[0].url, "https://cinamana.online/watch=2483370/");
  assert.deepEqual(parseCinemanaSearch("not json"), []);
});

test("parses every Cinemana Server.php shape", () => {
  const master = parseCinemanaServer(
    `<script>const masterUrl = "https://s302d2.downet.net/download/1796414719/6b11cb/Bab.Al.Hara.S13E31.mp4";</script>`,
  );
  assert.equal(master.type, "stream");
  assert.equal(master.kind, "mp4");

  const hls = parseCinemanaServer(
    `<video id="v"></video><script>const u='https://fvideo6d.ddns.me/2vod5n/x.mp4/playlist.m3u8';if(Hls.isSupported()){}</script>`,
  );
  assert.equal(hls.type, "stream");
  assert.equal(hls.kind, "m3u8");

  const acm = parseCinemanaServer(
    `<iframe src="https://cinamana.online/acm.php?url=https%3A%2F%2Fmp4plus.cyou%2Fembed-x.html" sandbox="allow-scripts"></iframe>`,
  );
  assert.equal(acm.type, "acm");
  assert.match(acm.url, /acm\.php\?url=/);

  const legacy = parseCinemanaServer(
    `Array ( [success] => 1 [sources] => Array ( [0] => Array ( [type] => hls [file] => https://master.c.scdns.io/stream/v2/x/master.m3u8 ) ) )`,
  );
  assert.equal(legacy.type, "stream");
  assert.equal(legacy.kind, "m3u8");

  const iframe = parseCinemanaServer(
    `<iframe src="https://geo.dailymotion.com/player/xdat4.html?video=xc086w6"></iframe>`,
  );
  assert.equal(iframe.type, "iframe");

  assert.deepEqual(parseCinemanaServer("RE_RENDER_NOW"), {
    type: "none",
    reason: "re-render",
  });
  assert.equal(parseCinemanaServer("").type, "none");
});

test("parses the Cinemana series index rendered on every episode page", () => {
  const html = `
    <button data-target="season-176056" class="season-trigger">موسم 1</button>
    <button data-target="season-186273" class="season-trigger">موسم 2</button>
    <div id="season-176056" class="season-wrapper hidden">
      <div class="episodes-grid">
        <a href="https://cinamana.online/watch=2227546/"><span>EP</span><span>8</span></a>
        <a href="https://cinamana.online/watch=2227799/"><span>EP</span><span>7</span></a>
      </div>
    </div>
    <div id="season-186273" class="season-wrapper">
      <div class="episodes-grid">
        <a href="https://cinamana.online/watch=3223080/"><span>EP</span><span>4</span></a>
        <a href="https://cinamana.online/watch=3219317/"><span>EP</span><span>1</span></a>
      </div>
      <button class="load-more-episodes" data-season="186273" data-page="2" data-current="3223080">عرض حلقات إضافية</button>
    </div>`;

  const index = parseCinemanaSeasons(html);
  assert.equal(index.seasons.length, 2);
  assert.deepEqual(
    index.seasons.map((s) => s.number),
    [1, 2],
  );
  assert.equal(index.episodes["176056"].length, 2);
  assert.equal(index.episodes["186273"][0].number, 4);
  assert.equal(index.episodes["186273"][0].id, "3223080");
  assert.deepEqual(index.loadMore, [
    { seasonId: "186273", page: 2, current: "3223080" },
  ]);

  assert.deepEqual(parseCinemanaEpisodeAnchors("<a href='/x'>no ep</a>"), []);
});

// ── Akwam ───────────────────────────────────────────────────────────────────

test("parses Akwam search results with season ordinals", () => {
  const html = `
    <div class="entry-image">
      <a href="https://akwam.ss/series/5429/باب-البنات-الموسم-التاسع" class="box">
        <img alt="باب البنات"/>
      </a>
    </div>
    <a href="https://akwam.ss/movie/991/oppenheimer">Oppenheimer</a>`;
  const items = parseAkwamSearch(html);
  assert.equal(items.length, 2);
  assert.equal(items[0].kind, "series");
  assert.equal(items[0].season, 9);
  assert.equal(items[1].kind, "movie");
});

test("parses Akwam episode lists and JSON-LD contentUrl", () => {
  const episodes = parseAkwamEpisodes(
    `<a href="https://akwam.ss/episode/100047/akane-banashi/الحلقة-4">الحلقة 4</a>
     <a href="https://akwam.ss/episode/99625/akane-banashi/الحلقة-3">الحلقة 3</a>`,
  );
  assert.equal(episodes.length, 2);
  assert.equal(episodes[0].number, 4);

  const url = parseAkwamContentUrl(
    `<script type="application/ld+json">{"@type":"VideoObject","contentUrl":"https://s203d1.dl365s.com/download/1796416846/6b11d3/Akane.Banashi.S01E04.mp4"}</script>`,
  );
  assert.equal(
    url,
    "https://s203d1.dl365s.com/download/1796416846/6b11d3/Akane.Banashi.S01E04.mp4",
  );
  assert.equal(parseAkwamContentUrl("<div>nothing</div>"), null);
});

// ── Mycima ──────────────────────────────────────────────────────────────────

test("parses the Mycima live-search endpoint, results, watch and player pages", () => {
  const endpoint = parseMycimaEndpoint(
    `window.MycimaLiveSearch = {"endpoint":"https://mycima.house/wp-content/themes/x/Ajaxt/Searching.php","minChars":"2"};`,
  );
  assert.equal(
    endpoint,
    "https://mycima.house/wp-content/themes/x/Ajaxt/Searching.php",
  );

  const results = parseMycimaSearch(
    `<a href="https://mycima.house/مشاهدة-مسلسل-الهيبة-حلقة-28/">الهيبة حلقة 28</a>`,
  );
  assert.equal(results.length, 1);
  assert.match(results[0].title, /الهيبة/);

  const watch = parseMycimaWatch(
    `<div data-watch="https://mycima-my.com/?my_player=decoy"></div>
     <div data-watch="https://mycima-my.com/?edn_player=real"></div>`,
  );
  assert.equal(watch, "https://mycima-my.com/?edn_player=real");

  assert.equal(
    parseMycimaPlayer(`const videoUrl = "https:\\/\\/ednlink.cddn.space\\/watch\\/x.mp4";`),
    "https://ednlink.cddn.space/watch/x.mp4",
  );
});

// ── AlooyTV ─────────────────────────────────────────────────────────────────

test("parses AlooyTV search results and watch pages", () => {
  const results = parseAlooySearch(
    `<h3><a href="https://bt.alooy-tv.xyz/watch/sbozoz5s7u5u.html">شجر الحور ج3 مدبلج</a></h3>`,
  );
  assert.equal(results.length, 1);
  assert.equal(results[0].title, "شجر الحور ج3 مدبلج");

  const watch = parseAlooyWatch(`
    <div class="movie-payer">
      <video controlsList="nodownload" controls>
        <source src="https://vid5.ujeklsj.site/Shajar-Al-Hoor-3/01.mp4" type="video/mp4" />
        <source src="https://vid5.ujeklsj.site/Shajar-Al-Hoor-3/01.mp4" type="video/webm" />
      </video>
    </div>
    <div class="season">
      <div class="movie-heading"><span>الموسم الثالث</span></div>
      <a href="https://bt.alooy-tv.xyz/watch/sbozoz5s7u5u.html?key=oc2e7jang2sj" class="btn btn-inline btn-ep">Ep#1</a>
      <a href="https://bt.alooy-tv.xyz/watch/sbozoz5s7u5u.html?key=aj1skripaxqr" class="btn btn-inline btn-ep">Ep#2</a>
    </div>`);
  assert.equal(watch.sources.length, 1); // mp4 + webm share one URL
  assert.equal(watch.seasons.length, 1);
  assert.equal(watch.seasons[0].number, 3);
  assert.equal(watch.seasons[0].episodes[1].number, 2);
  assert.equal(watch.seasons[0].episodes[1].key, "aj1skripaxqr");
});

// ── Wecima / okstream ───────────────────────────────────────────────────────

test("parses Wecima search, servers, seasons and episodes", () => {
  const results = parseWecimaSearch(
    JSON.stringify([
      { url: "https://wecima.sbs/movie/MTU1NDk/x", text: "Spider", poster: "p" },
      { url: null, text: "broken" },
    ]),
  );
  assert.equal(results.length, 1);
  assert.equal(results[0].title, "Spider");

  const servers = parseWecimaServers(
    `<btn data-xpage="15549" data-url="HM6Ly93d3cudmlka2luZy5uZXQvZW1iZWQvbW92aWUvOTYxMw==" class="hoverable activable"><strong>vidsr</strong></btn>
     <btn data-xpage="16334" data-url="" class="hoverable"><strong>Mixdrop</strong></btn>`,
  );
  assert.equal(servers[0].url, "https://www.vidking.net/embed/movie/9613");
  assert.equal(servers[1].url, null);

  const seasons = parseWecimaSeasons(
    `<a href="https://wecima.sbs/serie/OTk2NA/x" class="SeasonsEpisodes selected ">الموسم 1</a>`,
  );
  assert.equal(seasons[0].number, 1);

  const episodes = parseWecimaEpisodes(
    `<a class="hoverable activable " href="https://wecima.sbs/watch/OTk2NA/episode/145989/x"><episodetitle>الحلقة 8</episodetitle></a>`,
  );
  assert.equal(episodes[0].number, 8);
});

test("unpacks Dean-Edwards packed JW configs without executing them", () => {
  const packed = String.raw`eval(function(p,a,c,k,e,d){while(c--)if(k[c])p=p.replace(new RegExp('\\b'+e(c)+'\\b','g'),k[c]);return p}('0:[{1:"2"}]',10,3,'sources|file|https://x/master.m3u8'.split('|'),0,{}))`;
  assert.equal(unpackDeanEdwards(packed), `sources:[{file:"https://x/master.m3u8"}]`);
  assert.equal(unpackDeanEdwards("var x = 1;"), null);

  const embed = parseOkstreamEmbed(`<script>${packed}</script>`);
  assert.equal(embed.url, "https://x/master.m3u8");
  assert.equal(embed.kind, "m3u8");
  assert.equal(parseOkstreamEmbed("<html></html>"), null);
});

// ── FaselHD ─────────────────────────────────────────────────────────────────

test("parses FaselHD search, player tokens, seasons and episodes", () => {
  const results = parseFaselSearch(
    `<div class="postDiv"><a href="https://web12318x.faselhdx.life/movies/%d9%81%d9%8a%d9%84%d9%85-spider-man-2026"><div class="imgdiv-class"><img alt="فيلم Spider-Man 2026 مترجم"/></div></a></div>`,
    "https://web12318x.faselhdx.life",
  );
  assert.equal(results.length, 1);
  assert.equal(results[0].kind, "movies");
  assert.match(results[0].title, /Spider-Man/);

  const players = parseFaselPlayerUrls(
    `<li onclick="player_iframe.location.href = 'https://web12318x.faselhdx.life/video_player?player_token=ABC%3D'"></li>`,
    "https://web12318x.faselhdx.life",
  );
  assert.equal(
    players[0],
    "https://web12318x.faselhdx.life/video_player?player_token=ABC%3D",
  );

  const seasons = parseFaselSeasons(
    `<div class="seasonDiv" onclick="window.location.href = 'https://web12318x.faselhdx.life/series/x-الموسم-الأول'"><div class="title">موسم 1</div></div>`,
    "https://web12318x.faselhdx.life",
  );
  assert.equal(seasons[0].number, 1);

  const episodes = parseFaselEpisodes(
    `<div class="epAll" id="epAll"><a href="https://web12318x.faselhdx.life/episodes/x-الحلقة-1-n8" class="active">الحلقة 1</a></div>`,
    "https://web12318x.faselhdx.life",
  );
  assert.equal(episodes[0].number, 1);
});

// ── Lodynet ─────────────────────────────────────────────────────────────────

test("parses Lodynet search API and base64 server list", () => {
  const items = parseLodynetSearch(
    JSON.stringify([
      "باب الحارة",
      [
        {
          Title: "مسلسل علي بابا مترجم",
          Url: "category/%d9%85%d8%b3%d9%84%d8%b3%d9%84",
          Category: "مسلسلات هندية",
          Cover: "https://x/y.jpg",
          score: 1,
        },
      ],
    ]),
  );
  assert.equal(items.length, 1);
  assert.equal(items[0].title, "مسلسل علي بابا مترجم");
  assert.match(items[0].url, /^https:\/\/lodynet\.watch\/category\//);

  const servers = parseLodynetServers(
    `const PostData = { ServersWatch: [{"Name":"ViD LO","Embed":"aHR0cHM6Ly93d3cudmlkbG8udXMvZW1iZWQtMGptb2Z2cnNtang2Lmh0bWw=","Id":116413,"Encrypted":false}], ID: 1 };`,
  );
  assert.equal(servers[0].name, "ViD LO");
  assert.equal(servers[0].url, "https://www.vidlo.us/embed-0jmofvrsmjx6.html");
  assert.deepEqual(parseLodynetServers("const PostData = { ServersWatch: [] };"), []);
});

// ── Shahid4u ────────────────────────────────────────────────────────────────

test("parses Shahid4u search, watch metadata (incl. honeypot) and wrapper", () => {
  const results = parseShahidSearch(
    `<a href="https://shahied-4u.net/film/فيلم-spider" class="show-card"><img alt="فيلم Spider Man 2018 مترجم"></a>`,
  );
  assert.equal(results.length, 1);
  assert.match(results[0].title, /Spider Man/);

  assert.equal(
    parseShahidWatchLink(
      `<a href="https://shahied-4u.net/watch/فيلم-spider" class="btn watch">مشاهدة الآن</a>`,
    ),
    "https://shahied-4u.net/watch/فيلم-spider",
  );

  const meta = parseShahidWatchMeta(`
    <script>
      const servers = [{"id":266,"name":"vinovo","rank":2,"resolve_token":"HONEY"},{"id":266,"name":"vinovo","rank":2,"resolve_token":"REAL"}];
      const watchResolveKey = "66bd8b89";
      const resolveUrl = "https:\\/\\/shahied-4u.net\\/watch\\/resolve";
      const csrfToken = "cMcSHEDF";
    </script>
    <button type="button" class="btn-server" data-honeytoken="watch" data-token="HONEY" tabindex="-1" aria-hidden="true" style="display:none!important"></button>`);
  assert.equal(meta.servers.length, 2);
  assert.equal(meta.key, "66bd8b89");
  assert.equal(meta.csrf, "cMcSHEDF");
  assert.equal(meta.resolveUrl, "https://shahied-4u.net/watch/resolve");
  assert.deepEqual(meta.honeyTokens, ["HONEY"]);

  assert.equal(
    parseShahidWrapper(`<iframe src="https://vinovo.to/e/og61r5e3f6d1j4"></iframe>`),
    "https://vinovo.to/e/og61r5e3f6d1j4",
  );
});

// ── Vinovo ──────────────────────────────────────────────────────────────────

test("parses the Vinovo embed page, token response and embed code", () => {
  const embed = parseVinovoEmbed(`
    <meta name="token" content="4630b5461f9ddf8c2e26e9514e669c6a">
    <meta name="file_code" content="5qqe6gygtn6360">
    <meta name="noab" content="1">
    <video data-base="https://fs-af093e.vincdn.net"></video>`);
  assert.equal(embed.token, "4630b5461f9ddf8c2e26e9514e669c6a");
  assert.equal(embed.fileCode, "5qqe6gygtn6360");
  assert.equal(embed.noab, "1");
  assert.equal(embed.dataBase, "https://fs-af093e.vincdn.net");

  assert.equal(
    parseVinovoToken(`{"status":"ok","token":"5qqe6gygtn6360/yaJxn/1796352131"}`),
    "5qqe6gygtn6360/yaJxn/1796352131",
  );
  assert.equal(parseVinovoToken(`{"status":"fail","message":"Invalid csrf"}`), null);
  assert.equal(parseVinovoCode("https://vinovo.to/e/og61r5e3f6d1j4"), "og61r5e3f6d1j4");
  assert.equal(parseVinovoCode("https://example.com"), null);
});

test("parses Akwam movie quality links", () => {
  const links = parseAkwamWatchLinks(
    `<a href="https://akwam.ss/watch/151616/9286/oppenheimer">1080p</a>
     <a href="https://akwam.ss/watch/151616/9286/oppenheimer">1080p</a>
     <a href="https://akwam.ss/watch/151614/9286/oppenheimer">720p</a>`,
  );
  assert.deepEqual(links, [
    "https://akwam.ss/watch/151616/9286/oppenheimer",
    "https://akwam.ss/watch/151614/9286/oppenheimer",
  ]);
  assert.deepEqual(parseAkwamWatchLinks("<div>nothing</div>"), []);
});
