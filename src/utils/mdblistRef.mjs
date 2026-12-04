// ── MDBList list references ──────────────────────────────────────────────────
// Pure helpers (no React / storage) so they can be unit-tested.

/**
 * Accepts what a user is likely to paste:
 *   https://mdblist.com/lists/user/slug
 *   mdblist.com/lists/user/slug/json
 *   user/slug
 *   1234 (list id)
 * @returns {{listId: number}|{username: string, slug: string}|null}
 */
export function parseListReference(input) {
  const text = String(input ?? "").trim();
  if (!text) return null;
  if (/^\d{1,12}$/.test(text)) return { listId: Number(text) };

  const urlMatch = text.match(
    /^(?:https?:\/\/)?(?:www\.)?mdblist\.com\/lists\/([^/?#]+)\/([^/?#]+)/i,
  );
  if (urlMatch) {
    const slug = decodeURIComponent(urlMatch[2]).replace(/\/json$/i, "");
    if (!slug) return null;
    return { username: decodeURIComponent(urlMatch[1]), slug };
  }

  const pair = text.match(/^([a-z0-9][a-z0-9._-]*)\/([a-z0-9][a-z0-9._-]*)$/i);
  if (pair) return { username: pair[1], slug: pair[2] };
  return null;
}

export function listReferenceLabel(list) {
  if (!list) return "";
  if (list.listId) return `#${list.listId}`;
  return `${list.username}/${list.slug}`;
}
