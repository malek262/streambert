import { useLayoutEffect, useRef } from "react";

// All routes share the same scroll container. Reset before paint so lazy
// content cannot inherit the previous route's offset.
export default function usePageScroll(page, selection) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    ref.current?.scrollTo({ top: 0, behavior: "instant" });
  }, [page, selection]);
  return ref;
}
