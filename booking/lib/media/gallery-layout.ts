/** A presentation order never changes source IDs, filename labels or release approval. */
export type Layout = { order: string[]; hidden: string[] };
export type SavedLayout = Layout & { revision: string | null };
export type GalleryPhoto = { id: string; url: string; label: string };

export function validLayout(layout: Layout, ids: readonly string[]) {
  const { order, hidden } = layout;
  if (
    !Array.isArray(order) ||
    !Array.isArray(hidden) ||
    !ids.length ||
    ids.length > 1000 ||
    order.length !== ids.length ||
    hidden.length > ids.length
  )
    return false;
  const valid = new Set(ids);
  return (
    valid.size === ids.length &&
    new Set(order).size === order.length &&
    new Set(hidden).size === hidden.length &&
    order.every((id) => valid.has(id)) &&
    hidden.every((id) => valid.has(id))
  );
}

// Old images drop out, newly released images appear at the end. Hidden images
// keep their slots so restoring them puts them back where they were.
export function reconcile(layout: Layout, ids: readonly string[]): Layout {
  const available = new Set(ids);
  const order = layout.order.filter((id) => available.delete(id));
  order.push(...available);
  const hidden = new Set(layout.hidden);
  return { order, hidden: order.filter((id) => hidden.has(id)) };
}

export function visiblePhotos<T extends { id: string }>(photos: T[], layout: Layout): T[] {
  const byId = new Map(photos.map((photo) => [photo.id, photo]));
  const hidden = new Set(layout.hidden);
  return layout.order.flatMap((id) => {
    const photo = byId.get(id);
    return photo && !hidden.has(id) ? [photo] : [];
  });
}

export function setVisibility(layout: Layout, ids: string[], show: boolean): Layout {
  const hidden = new Set(layout.hidden);
  for (const id of ids) {
    if (show) hidden.delete(id);
    else hidden.add(id);
  }
  return { ...layout, hidden: layout.order.filter((id) => hidden.has(id)) };
}

// The destination is the one-based position of the first selected photo
// after moving the group. Selection order never reverses the photos.
export function moveGroup(layout: Layout, ids: string[], destination: number): Layout {
  const selected = new Set(ids);
  const hidden = new Set(layout.hidden);
  const shown = layout.order.filter((id) => !hidden.has(id));
  const block = shown.filter((id) => selected.has(id));
  if (!block.length || !Number.isInteger(destination)) return layout;
  const rest = shown.filter((id) => !selected.has(id));
  const start = Math.max(0, Math.min(destination - 1, rest.length));
  rest.splice(start, 0, ...block);
  let i = 0;
  return { ...layout, order: layout.order.map((id) => (hidden.has(id) ? id : rest[i++])) };
}

// A drop on a selected thumbnail has no effect, even in a scattered selection.
export function dropGroup(layout: Layout, ids: string[], target: string, after: boolean): Layout {
  if (ids.includes(target)) return layout;
  const skip = new Set([...layout.hidden, ...ids]);
  const position = layout.order.filter((id) => !skip.has(id)).indexOf(target);
  return position < 0 ? layout : moveGroup(layout, ids, position + (after ? 2 : 1));
}

// Number after removing hidden photos. A single JPEG and a smaller selection
// keep the same filenames as the complete visible set.
export function numberedPhotos<T extends { id: string }>(visible: T[]) {
  const width = Math.max(3, String(visible.length).length);
  return visible.map((photo, index) => {
    const number = String(index + 1).padStart(width, "0");
    const label = photo.id.endsWith(":stage")
      ? "-virtually-staged"
      : photo.id.endsWith(":declutter")
        ? "-ai-edited"
        : "";
    return { ...photo, name: number + label + ".jpg" };
  });
}
