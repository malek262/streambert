import assert from "node:assert/strict";
import test from "node:test";
import {
  parseAjaxtConfig,
  parseAkwamContentUrl,
  parseAkwamEpisodes,
  parseAkwamSearch,
  parseAkwamWatchLinks,
  parseAlooySearch,
  parseAlooyWatch,
  parseCinemanaEpisodeAnchors,
  parseCinemanaFound,
  parseCinemanaSearch,
  parseCinemanaSeasons,
  parseCinemanaServer,
  parseFaselDirectEpisodes,
  parseFaselEpisodes,
  parseFaselPlayerUrls,
  parseFaselSearch,
  parseFaselSeasons,
  parseGovidHex,
  parseGovidIframe,
  parsePackedLinks,
  parseSitemapIndex,
  parseAkwamSitemap,
  parseWatchServers,
  parseWatchServerList,
  parseAlooyAutocomplete,
  parseFaselPageSeason,
  parseFaselServerList,
  uqloadEmbedUrl,
  unwrapMycimafsd,
  parseLodynetSearch,
  parseLodynetSearchPage,
  parseLodynetServers,
  parseMycimaEndpoint,
  parseMycimaPlayer,
  parseMycimaSearch,
  parseMycimaWatch,
  parseOkstreamEmbed,
  parsePackedStreams,
  parseShahidSearch,
  parseShahidEpisodeList,
  parseShahidEpisodes,
  parseShahidWatchLink,
  parseShahidWatchMeta,
  parseShahidWrapper,
  parseVinovoCode,
  parseVinovoEmbed,
  parseVinovoToken,
  parseWecimaEpisodes,
  parseWecimaNonce,
  parseWecimaSearch,
  parseWecimaSeasons,
  parseWecimaServers,
  unpackDeanEdwards,
} from "../src/ipc/arabicParsers.js";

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
    `<ul><li class="active hoverable activable"><a class="no-ajax" data-season="121150" href="/season/121150" aria-label="Season الاول مترجم">الموسم الاول مترجم</a></li>
     <li class="hoverable"><a class="no-ajax" data-season="121151" href="/season/121151">الموسم الثاني مترجم</a></li></ul>`,
  );
  assert.equal(seasons.length, 2);
  assert.equal(seasons[0].id, "121150");
  assert.equal(seasons[0].number, 1);
  assert.equal(seasons[0].active, true);
  assert.equal(seasons[1].number, 2);
  assert.equal(seasons[1].active, false);

  const episodes = parseWecimaEpisodes(
    `<a class="hoverable activable" href="https://wecima.energy/watch/OTk2NA/episode/145989/x"><episodetitle>الحلقة 8</episodetitle></a>
     <a class="hoverable" href="https://wecima.energy/watch/OTk2NA/episode/145990/x"><episodetitle>الحلقة 9</episodetitle></a>`,
  );
  assert.equal(episodes[0].number, 8);
  assert.equal(episodes[1].url, "https://wecima.energy/watch/OTk2NA/episode/145990/x");
});

test("parses the watch servers, govid chain, uqload rewrite and packed links", () => {
  const servers = parseWatchServers(
    `<li data-watch="https://govid.live/play/=abc">Vidsharing</li>
     <li data-watch="https://mycima-my.com/?edn_player=1GCDU">Mycima</li>
     <li data-honeytoken="x">ad</li>`,
  );
  assert.deepEqual(servers, [
    "https://govid.live/play/=abc",
    "https://mycima-my.com/?edn_player=1GCDU",
  ]);

  const iframe = parseGovidIframe(
    `<iframe src="https://mycima.help/hidden"></iframe>
     <iframe referrerpolicy="no-referrer" src="https://govid.live/e/200654/?pic=aHR0cHM6Ly9teWNpbWEucGFnZS8="></iframe>`,
  );
  assert.equal(iframe, "https://govid.live/e/200654/?pic=aHR0cHM6Ly9teWNpbWEucGFnZS8=");

  const hex = Buffer.from("https://govid.live/video-233973.m3u8?tokenbaseip=abc").toString("hex");
  assert.equal(
    parseGovidHex(`<script>const Mohix = "${hex}";</script>`),
    "https://govid.live/video-233973.m3u8?tokenbaseip=abc",
  );

  assert.equal(
    uqloadEmbedUrl("https://uqload.vc/e/n113kd8jqotv_n"),
    "https://uqload.vc/embed-n113kd8jqotv_n.html",
  );
  assert.equal(
    unwrapMycimafsd(
      `https://akhbarworld.online?mycimafsd=${Buffer.from("https://fastvip.space/e/dr6x4t1eazop").toString("base64")}`,
    ),
    "https://fastvip.space/e/dr6x4t1eazop",
  );

  const packed = String.raw`eval(function(p,a,c,k,e,d){while(c--)if(k[c])p=p.replace(new RegExp('\\b'+e(c)+'\\b','g'),k[c]);return p}('0:"1"',10,2,'hls2|https://strm8.uqload.vc/hls2/01/x/master.m3u8'.split('|'),0,{}))`;
  assert.deepEqual(parsePackedLinks(`<script>${packed}</script>`), [
    "https://strm8.uqload.vc/hls2/01/x/master.m3u8",
  ]);

  const config = parseAjaxtConfig(
    `<script>var AjaxtURL = "https://mycima.coupons/wp-content/themes/mycima/Ajaxt/"; var x = {post_id: '1187246'};</script>`,
  );
  assert.deepEqual(config, {
    ajaxBase: "https://mycima.coupons/wp-content/themes/mycima/Ajaxt/",
    postId: "1187246",
  });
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

// ── Internal servers ────────────────────────────────────────────────────────

test("reads the watch servers with the names the page gives them", () => {
  const servers = parseWatchServerList(
    `<li data-watch="https://govid.live/play/=abc">Vidsharing</li>
     <li data-watch="https://govid.live/play/=def"><span>StreamHG</span></li>
     <li data-honeytoken="x">ad</li>
     <div data-watch="https://mycima-my.com/?edn_player=1GCDU">no list markup</div>`,
  );
  assert.deepEqual(servers, [
    { url: "https://govid.live/play/=abc", label: "Vidsharing" },
    { url: "https://govid.live/play/=def", label: "StreamHG" },
    { url: "https://mycima-my.com/?edn_player=1GCDU", label: null },
  ]);
  // the plain list stays the plain list
  assert.deepEqual(parseWatchServers(`<li data-watch="a">x</li><li data-watch="a">y</li>`), ["a"]);
});

test("reads the FaselHD players with their names and numbers a page's own season", () => {
  const servers = parseFaselServerList(
    `<li class="active" onclick="player_iframe.location.href = 'https://web1.faselhdx.life/video_player?player_token=ABC%3D'">
       <a href="javascript:;"><i class="fa fa-play-circle"></i>سيرفر المشاهدة #01 </a>
     </li>
     <li onclick="player_iframe.location.href = 'https://web1.faselhdx.life/video_player?player_token=DEF%3D'">
       <a href="javascript:;">سيرفر المشاهدة #02 </a>
     </li>`,
    "https://web1.faselhdx.life",
  );
  assert.deepEqual(servers, [
    { url: "https://web1.faselhdx.life/video_player?player_token=ABC%3D", label: "سيرفر المشاهدة #01" },
    { url: "https://web1.faselhdx.life/video_player?player_token=DEF%3D", label: "سيرفر المشاهدة #02" },
  ]);

  const base = "https://web1.faselhdx.life";
  assert.equal(
    parseFaselPageSeason(
      `<a href="${base}/episodes/x-الموسم-الأول-الحلقة-1">الحلقة 1</a>
       <a href="${base}/episodes/x-الموسم-الأول-الحلقة-2">الحلقة 2</a>`,
      base,
    ),
    1,
  );
  // a page whose episodes carry no ordinal is numbered by its own heading
  assert.equal(
    parseFaselPageSeason(
      `<h1>مسلسل Dexter: Resurrection الموسم الثاني</h1>
       <a href="${base}/episodes/x-الحلقة-1">الحلقة 1</a>`,
      base,
    ),
    2,
  );
  assert.equal(parseFaselPageSeason("<p>nothing</p>", base), null);
});

test("reads the AlooYTV autocomplete payload", () => {
  assert.deepEqual(
    parseAlooyAutocomplete(
      JSON.stringify([
        { title: " مسلسل ما تراه ليس كما يبدو ", type: "TV-Series", url: "/watch/abc.html", image: "i.jpg" },
        { title: "no url", type: "Movie" },
        { title: "duplicate", url: "/watch/abc.html" },
      ]),
      "https://w.ilooytv.xyz",
    ),
    [
      {
        url: "https://w.ilooytv.xyz/watch/abc.html",
        title: "مسلسل ما تراه ليس كما يبدو",
        type: "TV-Series",
        image: "i.jpg",
      },
    ],
  );
  // the endpoint answers `null` when nothing matches
  assert.deepEqual(parseAlooyAutocomplete("null", "https://w.ilooytv.xyz"), []);
  assert.deepEqual(parseAlooyAutocomplete("<html>", "https://w.ilooytv.xyz"), []);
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

test("parses Shahid4u search, episode list, watch metadata (incl. honeypot) and wrapper", () => {
  // `/search?s=` → show-card anchors; /episode/ and /film/ differ by URL.
  const results = parseShahidSearch(
    `<div class="row">
       <a href="https://shiid4u.here/episode/%d9%85%d8%ae%d9%84%d9%88%d9%82-2023-%d8%a7%d9%84%d9%85%d9%88%d8%b3%d9%85-%d8%a7%d9%84%d8%ab%d8%a7%d9%86%d9%8a-%d8%a7%d9%84%d8%ad%d9%84%d9%82%d8%a9-1-%d9%85%d8%aa%d8%b1%d8%ac%d9%85%d8%a9"
          class="show-card">
         <span class="ep">الحلقة<br/>1</span><span class="categ">مسلسلات اسيوية</span>
         <p class="title">مخلوق جيونغسونغ Gyeongseong Creature الموسم الثاني الحلقة 1 مترجمة</p>
       </a>
       <a href="https://shiid4u.here/film/venom-2018" class="show-card">
         <span class="categ">افلام اجنبية</span>
         <p class="title">فيلم Venom 2018 مترجم</p>
       </a>
       <a href="https://shiid4u.here/category/asian/">مسلسلات اسيوية</a>
     </div>`,
  );
  assert.equal(results.length, 2);
  assert.match(results[0].title, /Gyeongseong Creature/);
  assert.equal(results[0].kind, "episode");
  assert.equal(results[0].episode, 1);
  assert.equal(results[0].category, "مسلسلات اسيوية");
  assert.equal(results[1].kind, "film");
  assert.equal(results[1].episode, null);

  // Episode page → the season's episodes: href first, class after.
  const list = parseShahidEpisodeList(
    `<div class="eps-list">
       <a href="https://shiid4u.here/episode/مسلسل-tulsa-king-الحلقة-6" class="epss active">الحلقة 6</a>
       <a href="https://shiid4u.here/episode/مسلسل-tulsa-king-الحلقة-1" class="epss ">الحلقة 1</a>
     </div>`,
  );
  assert.deepEqual(
    list.map((episode) => episode.number),
    [6, 1],
  );
  assert.match(list[0].url, /tulsa-king/);
  assert.deepEqual(parseShahidEpisodeList("<div>no list</div>"), []);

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

// ── Audit fixes ─────────────────────────────────────────────────────────────

test("parses Akwam's sitemap index and title index", () => {
  const children = parseSitemapIndex(
    `<sitemapindex>
       <sitemap><loc>https://akwam.ss/sitemap/series-0.xml</loc></sitemap>
       <sitemap><loc>https://akwam.ss/sitemap/movies-0.xml</loc></sitemap>
       <sitemap><loc>https://akwam.ss/sitemap/episodes-0.xml</loc></sitemap>
     </sitemapindex>`,
  );
  assert.deepEqual(children, [
    "https://akwam.ss/sitemap/series-0.xml",
    "https://akwam.ss/sitemap/movies-0.xml",
    "https://akwam.ss/sitemap/episodes-0.xml",
  ]);

  const entries = parseAkwamSitemap(
    `<urlset>
       <url><loc>https://akwam.ss/series/59/breaking-bad-الموسم-الاول</loc>
         <image:image><image:title>Breaking Bad الموسم الاول</image:title></image:image></url>
       <url><loc>https://akwam.ss/movie/227/الفيل-الأزرق-3</loc>
         <image:image><image:title>الفيل الأزرق</image:title></image:image></url>
       <url><loc>https://akwam.ss/episode/501/breaking-bad</loc></url>
     </urlset>`,
  );
  assert.equal(entries.length, 2);
  assert.equal(entries[0].kind, "series");
  assert.equal(entries[0].id, "59");
  assert.equal(entries[0].season, 1);
  assert.equal(entries[0].title, "Breaking Bad الموسم الاول");
  assert.equal(entries[1].kind, "movie");
  assert.equal(entries[1].title, "الفيل الأزرق");
  assert.equal(entries[1].season, null);
});

test("reads Wecima's live-search nonce and its new payload", () => {
  const nonce = parseWecimaNonce(
    `var WecimaPro = {"ajax":"https://wecima.energy/wp-admin/admin-ajax.php","nonce":"64793ae399","home":"https://wecima.energy/"};`,
  );
  assert.deepEqual(nonce, {
    ajax: "https://wecima.energy/wp-admin/admin-ajax.php",
    nonce: "64793ae399",
  });
  assert.equal(parseWecimaNonce("<html></html>"), null);

  const items = parseWecimaSearch(
    JSON.stringify({
      success: true,
      data: {
        items: [
          {
            id: 1288004,
            title: "مشاهدة مسلسل باب الحارة 13 الموسم 13 الحلقة 30",
            url: "https://wecima.energy/باب-الحارة/",
            image: "https://wecima.energy/img.jpg",
            year: "2023",
            quality: "720p WEB-DL",
          },
          { id: 2, title: "no url", url: null },
        ],
      },
    }),
  );
  assert.equal(items.length, 1);
  assert.equal(items[0].year, 2023);
  assert.equal(items[0].id, "1288004");
});

test("reads Mycima's /filtering/ results and ignores its navigation", () => {
  const results = parseMycimaSearch(
    `<header><a href="https://mycima.directory/movies/">افلام</a></header>
     <div class="BlocksHolder" id="MainFiltar">
       <div class="GridItem"><div class="Thumb--GridItem">
         <a href="https://mycima.directory/مسلسل-باب-الحارة-13-الحلقة-31/"
            title="مسلسل باب الحارة 13 الحلقة 31"><strong>مسلسل باب الحارة 13 الحلقة 31</strong></a>
       </div></div>
       <a href="/production/netflix/">Netflix</a>
       <a href="https://mycima.directory/category/arabic/">مسلسلات عربية</a>
     </div>`,
  );
  assert.equal(results.length, 1);
  assert.match(results[0].title, /الحلقة 31/);
  assert.match(results[0].url, /الحلقة-31/);
});

test("reads the episodes a FaselHD seasons page renders directly", () => {
  const episodes = parseFaselDirectEpisodes(
    `<a href="https://web121012x.faselhdx.life/episodes/مسلسل-tulsa-king-الموسم-الرابع-الحلقة-1">الحلقة 1</a>
     <a href="https://web121012x.faselhdx.life/episodes/مسلسل-tulsa-king-الموسم-الرابع-الحلقة-2">الحلقة 2</a>
     <a href="https://web121012x.faselhdx.life/seasons/مسلسل-tulsa-king">المواسم</a>`,
    "https://web121012x.faselhdx.life",
  );
  assert.deepEqual(
    episodes.map((episode) => [episode.season, episode.number]),
    [
      [4, 1],
      [4, 2],
    ],
  );
});

test("reads Lodynet's server-rendered search page and skips its marquee", () => {
  const results = parseLodynetSearchPage(
    `<a class="SuggestionsItems" href="https://lodynet.watch/latest/">أحدث الحلقات</a>
     <a href="https://lodynet.watch/مسلسل-قيود-القلب-مترجم-حلقة-243/">مسلسل قيود القلب مترجم حلقة 243</a>
     <a href="https://lodynet.watch/category/مسلسلات-هندية/">مسلسلات هندية</a>
     <a href="https://lodynet.watch/wp-content/uploads/x.jpg">صورة</a>`,
  );
  assert.equal(results.length, 1);
  assert.match(results[0].title, /قيود القلب/);
});

test("reads how many hits a Cinemana query holds", () => {
  assert.equal(parseCinemanaFound('{"found":102,"hits":[]}'), 102);
  assert.equal(parseCinemanaFound("{}"), null);
  assert.equal(parseCinemanaFound("not json"), null);
});

test("FaselHD category-prefixed paths, share links and slug seasons", () => {
  const base = "https://web12120x.faselhdx.life";

  // /asian-series/ and /asian-episodes/ are the live paths next to the plain ones
  const results = parseFaselSearch(
    `<div class="postDiv"><a href="${base}/asian-series/%d9%85%d8%b3%d9%84%d8%b3%d9%84-manipulated-%d8%a7%d9%84%d9%85%d9%88%d8%b3%d9%85-%d8%a7%d9%84%d8%a7%d9%88%d9%84">
       <div class="imgdiv-class"><img alt="مسلسل The Manipulated الموسم الاول"/></div>
       <div class="h1">مسلسل The Manipulated الموسم الاول</div>
     </a></div>`,
    base,
  );
  assert.deepEqual(results, [
    {
      url: `${base}/asian-series/%d9%85%d8%b3%d9%84%d8%b3%d9%84-manipulated-%d8%a7%d9%84%d9%85%d9%88%d8%b3%d9%85-%d8%a7%d9%84%d8%a7%d9%88%d9%84`,
      kind: "seasons",
      title: "مسلسل The Manipulated الموسم الاول",
    },
  ]);

  const episodes = parseFaselEpisodes(
    `<a href="${base}/asian-episodes/%d9%85%d8%b3%d9%84%d8%b3%d9%84-manipulated-%d8%a7%d9%84%d8%ad%d9%84%d9%82%d8%a9-8">الحلقة 8</a>
     <a href="https://telegram.me/share/url?url=${base}/asian-episodes/%d9%85%d8%b3%d9%84%d8%b3%d9%84-manipulated-%d8%a7%d9%84%d8%ad%d9%84%d9%82%d8%a9-9">شارك</a>`,
    base,
  );
  assert.equal(episodes.length, 1, "a share link is not an episode");
  assert.equal(episodes[0].number, 8);
  assert.match(episodes[0].url, /\/asian-episodes\//);

  // The season ordinal comes from the slug: the title block above the script
  // belongs to the previous season on these pages.
  const seasons = parseFaselSeasons(
    `<div class="title">مسلسل breaking bad الموسم الأول</div>
     <script>window.location.href = '${base}/series/breaking-bad-الموسم-الأول'</script>
     <div class="title">موسم 1</div>
     <script>window.location.href = '${base}/series/breaking-bad-الموسم-الثاني'</script>`,
    base,
  );
  assert.deepEqual(
    seasons.map((season) => season.number),
    [1, 2],
  );

  const direct = parseFaselDirectEpisodes(
    `<a href="${base}/asian-episodes/%d9%85%d8%b3%d9%84%d8%b3%d9%84-manipulated-%d8%a7%d9%84%d9%85%d9%88%d8%b3%d9%85-%d8%a7%d9%84%d8%a7%d9%88%d9%84-%d8%a7%d9%84%d8%ad%d9%84%d9%82%d8%a9-8">الحلقة 8</a>`,
    base,
  );
  assert.deepEqual(direct.map((entry) => [entry.season, entry.number]), [[1, 8]]);
});
