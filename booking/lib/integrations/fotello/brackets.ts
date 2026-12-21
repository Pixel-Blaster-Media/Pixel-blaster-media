export type Capture = { time: number; ev: number; camera: string };

export function describeGroups(groups: number[]) {
  const singles = groups.filter((size) => size === 1).length;
  const brackets = groups.length - singles;
  return [
    singles && singles + (singles === 1 ? " single photo" : " single photos"),
    brackets && brackets + (brackets === 1 ? " HDR set" : " HDR sets"),
  ].filter(Boolean).join(" · ");
}

export function suggestBrackets(tags: (Capture | null)[]) {
  // An odd, evenly spaced exposure series taken in a single burst. If exposure
  // compensation or camera time is missing, leave the files as singles.
  const groups: number[] = [];
  for (let i = 0; i < tags.length;) {
    const first = tags[i];
    let count = 1;
    if (first && first.camera && Number.isFinite(first.time)) {
      const values = new Set<number>();
      let last = first.time;
      for (const tag of tags.slice(i, i + 9)) {
        if (
          !tag ||
          !Number.isFinite(tag.time) ||
          !Number.isFinite(tag.ev) ||
          tag.camera !== first.camera ||
          tag.time < last ||
          tag.time - last > 3000 ||
          tag.time - first.time > 10000 ||
          values.has(tag.ev)
        )
          break;
        last = tag.time;
        values.add(tag.ev);
      }
      const sorted = [...values].sort((a, b) => a - b);
      const step = sorted[1] - sorted[0];
      if (
        sorted.length >= 3 &&
        sorted.length % 2 === 1 &&
        step >= 0.3 &&
        sorted.every((ev, j) => Math.abs(ev - sorted[0] - j * step) < 0.1)
      )
        count = sorted.length;
    }
    groups.push(count);
    i += count;
  }
  return groups;
}

export function changeBoundary(groups: number[], index: number) {
  let offset = 0;
  for (const [i, size] of groups.entries()) {
    if (index === offset && i > 0)
      return [...groups.slice(0, i - 1), groups[i - 1] + size, ...groups.slice(i + 1)];
    if (index > offset && index < offset + size)
      return [...groups.slice(0, i), index - offset, offset + size - index, ...groups.slice(i + 1)];
    offset += size;
  }
  return groups;
}

// Filter inside the reviewed brackets. Re-running detection or chunking the
// remaining files could combine the last exposure of one room with the next.
export function reviewGroups<T extends { ev?: number }>(
  photos: T[],
  groups: number[],
  skipped: ReadonlySet<T>,
) {
  let offset = 0;
  const rows = groups.map((count) => {
    const start = offset;
    offset += count;
    const members = photos.slice(start, offset);
    const selected = members.filter((photo) => !skipped.has(photo));
    const candidates = selected.length ? selected : members;
    // A camera might shoot 0, -2, +2 or -2, 0, +2.
    const cover = candidates.reduce((best, item) =>
      Math.abs(item.ev ?? Infinity) < Math.abs(best.ev ?? Infinity) ? item : best,
    );
    return { start, members, selected, cover };
  });
  return {
    rows,
    photos: rows.flatMap((row) => row.selected),
    groups: rows.map((row) => row.selected.length).filter(Boolean),
    partial: rows.some((row) => row.selected.length > 0 && row.selected.length < row.members.length),
  };
}
