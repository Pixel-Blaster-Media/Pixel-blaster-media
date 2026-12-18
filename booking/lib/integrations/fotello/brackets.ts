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
