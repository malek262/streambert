import { useState } from "react";
import { createRoot } from "react-dom/client";
import "../../src/i18n";
import "../../src/styles/global.css";
import DiscoverBuilder from "../../src/components/discover/DiscoverBuilder";
import { createModel, getPresets } from "../../src/utils/discoveryModel.mjs";
import { PrimaryRating } from "../../src/components/RatingsPanel";
import { RankedShelf } from "../../src/components/HomeRow";
import Sidebar from "../../src/components/Sidebar";
import MediaCard from "../../src/components/MediaCard";
import Rail from "../../src/components/Rail";
import usePageScroll from "../../src/utils/usePageScroll";
import ProviderMark from "../../src/components/ProviderMark";

const movies = Array.from({ length: 10 }, (_, i) => ({
  id: i + 1,
  title: `Midnight ${i + 1}`,
  media_type: "movie",
  release_date: "2020-01-01",
  genre_ids: [80, 18],
  vote_average: 7.3,
}));

function ShelfFixture() {
  const [watched, setWatched] = useState({ movie_1: true });
  const [page, setPage] = useState("home");
  const mainRef = usePageScroll(page);
  const [saved, setSaved] = useState(movies.slice(0, 2));
  return (
    <>
      <Sidebar
        savedList={saved}
        onChangeShortcut={(item) => setSaved((list) => list.filter((x) => x !== item))}
        page={page}
        onNavigate={setPage}
        onDiscover={() => setPage("discover")}
      />
      <main className="main" ref={mainRef} data-page={page}>
        <RankedShelf items={movies} title="Top 10 Today" ratingsMap={{}} />
        <div className="section discover-grid">
          <Rail label="Watchlist">
            {movies.map((item) => (
              <MediaCard
                key={item.id}
                item={item.id === 2 ? { ...item, media_type: "tv" } : item}
                watched={watched}
                onMarkWatched={(key) =>
                  setWatched((prev) => ({ ...prev, [key]: true }))
                }
                onMarkUnwatched={(key) =>
                  setWatched((prev) => ({ ...prev, [key]: false }))
                }
                menuItems={[{ label: "Hide from Home", onClick: () => {} }]}
                imdbRating={8.5}
                onToggleSave={() => {}}
              />
            ))}
          </Rail>
        </div>
        <div className="provider-row provider-row--network">
          <ProviderMark name="Netflix" logo="/fixture-a.png" />
          <ProviderMark name="Netflix Standard with Ads" logo="/fixture-b.png" />
        </div>
        <div style={{ height: "100vh" }} />
      </main>
    </>
  );
}

function Fixture() {
  const [model, setModel] = useState(createModel);
  return (
    <main className="discover-page">
      <h1 className="discover-title">Discover</h1>
      <DiscoverBuilder
        model={model}
        mode="browse"
        backend="tmdb"
        mediaType="movie"
        hasMdblistKey
        showBackendSwitch
        onChange={setModel}
        onApply={setModel}
        presets={getPresets("tmdb", "movie")}
      />
      <PrimaryRating ratings={{ imdb: { value: 7.1, votes: 1832 } }} />
    </main>
  );
}

const shelf = location.search === "?view=shelf";
if (shelf) document.body.classList.add("no-anim");
createRoot(document.getElementById("root")).render(
  shelf ? <ShelfFixture /> : <Fixture />,
);
