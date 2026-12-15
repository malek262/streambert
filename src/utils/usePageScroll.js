import { useEffect, useLayoutEffect, useRef } from "react";

// All routes share the same scroll container. Reset before paint so lazy
// content cannot inherit the previous route's offset. Discover is the one
// route that keeps its place: its offset is tracked while the page is on
// screen and restored when the same session comes back from a title.
export default function usePageScroll(page, selection, session = null) {
  const ref = useRef(null);
  const memory = useRef({ page: null, key: null, offset: 0 });

  // Leaving a route can shrink the container before the layout effect reads
  // it, so the offset is recorded while Discover is still the visible page.
  useEffect(() => {
    const node = ref.current;
    if (!node || page !== "discover" || !session) return undefined;
    const track = () => {
      if (memory.current.page !== "discover" || memory.current.key !== session) return;
      memory.current.offset = node.scrollTop;
    };
    node.addEventListener("scroll", track, { passive: true });
    return () => node.removeEventListener("scroll", track);
  }, [page, session]);

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const previous = memory.current.page;
    memory.current.page = page;
    const keeps = page === "discover" && Boolean(session);
    const restore = keeps && previous !== "discover" && memory.current.key === session;
    if (keeps) {
      memory.current.key = session;
      if (!restore) memory.current.offset = 0;
    }
    node.scrollTo({ top: restore ? memory.current.offset : 0, behavior: "instant" });
  }, [page, selection, session]);

  return ref;
}
