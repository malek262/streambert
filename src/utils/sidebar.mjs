export function setShortcut(saved, item, visible) {
  const key = `${item.media_type}_${item.id}`;
  if (!saved[key]) return saved;
  const record = { ...saved[key] };
  if (visible) delete record.sidebarHidden;
  else record.sidebarHidden = true;
  return { ...saved, [key]: record };
}

// A drag only reorders the visible slots. Hidden titles retain their library positions.
export function orderWithShortcuts(saved, order, shortcuts) {
  const keys = [...new Set([...(order || []), ...Object.keys(saved)])].filter(
    (key) => saved[key],
  );
  if (!shortcuts) return keys;
  const visible = new Set(keys.filter((key) => !saved[key].sidebarHidden));
  const reordered = [...new Set([...shortcuts, ...visible])].filter((key) =>
    visible.has(key),
  );
  let index = 0;
  return keys.map((key) => (visible.has(key) ? reordered[index++] : key));
}
