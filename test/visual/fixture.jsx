import { useState } from "react";
import { createRoot } from "react-dom/client";
import "../../src/i18n";
import "../../src/styles/global.css";
import DiscoverBuilder from "../../src/components/discover/DiscoverBuilder";
import { createModel, getPresets } from "../../src/utils/discoveryModel.mjs";
import { PrimaryRating } from "../../src/components/RatingsPanel";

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

createRoot(document.getElementById("root")).render(<Fixture />);
