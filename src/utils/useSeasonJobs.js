import { useEffect, useState } from "react";

/** The jobs of the season queue, kept current while the queue changes. */
export default function useSeasonJobs() {
  const [jobs, setJobs] = useState([]);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      window.electron
        ?.listSeasonJobs?.()
        .then((list) => {
          if (!cancelled) setJobs(Array.isArray(list) ? list : []);
        })
        .catch(() => {});
    };
    load();
    const off = window.electron?.onSeasonJobsChanged?.(load);
    return () => {
      cancelled = true;
      off?.();
    };
  }, []);

  return jobs;
}
