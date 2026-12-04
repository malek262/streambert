import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

// Loading overlay shown while the main process resolves a title-resolved
// (Arabic / general) source. Mirrors HiAnimeLoader but with the stages that
// tier actually goes through.

const STEPS = [
  { id: "search", labelKey: "sources.steps.search" },
  { id: "match", labelKey: "sources.steps.match" },
  { id: "episodes", labelKey: "sources.steps.episodes" },
  { id: "stream", labelKey: "sources.steps.stream" },
  { id: "player", labelKey: "sources.steps.player" },
];

export default function ArabicSourceLoader({ playerStarting }) {
  const { t } = useTranslation();
  const [stage, setStage] = useState("search");

  useEffect(() => {
    setStage("search");
    const off = window.electron?.onArabicProgress?.((next) => {
      if (next) setStage(next);
    });
    return () => {
      if (typeof off === "function") off();
    };
  }, []);

  const current = playerStarting
    ? STEPS.length - 1
    : Math.max(
        0,
        STEPS.findIndex((s) => s.id === stage),
      );

  return (
    <>
      <div className="spinner" />
      <span style={{ fontSize: 14, color: "var(--text2)" }}>
        {t("sources.resolving")}
      </span>
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 6,
          minWidth: 190,
        }}
        role="status"
        aria-live="polite"
      >
        {STEPS.map((step, i) => (
          <div
            key={step.id}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              fontSize: 12,
              color:
                i < current
                  ? "var(--text2)"
                  : i === current
                    ? "var(--text)"
                    : "var(--text3)",
              opacity: i > current ? 0.5 : 1,
              fontWeight: i === current ? 600 : 400,
            }}
          >
            <span style={{ width: 14, textAlign: "center" }}>
              {i < current ? "✓" : i === current ? "●" : "○"}
            </span>
            {t(step.labelKey)}
          </div>
        ))}
      </div>
    </>
  );
}
