// File names stay in this tab. Only a server-confirmed version can be selected.
export type CheckedFile = { name: string; id: string; reused: boolean };

export function batchReview(files: CheckedFile[], accepted: string[]) {
  const allowed = new Set(accepted);
  const ids = new Set<string>();
  const names = new Map<string, string>();
  const conflicts = new Set<string>();
  const gaps: string[] = [];
  const last = new Map<string, number>();
  let repeated = 0,
    unavailable = 0,
    reused = 0;
  for (const file of files) {
    const name = file.name.toLowerCase();
    if (names.has(name) && names.get(name) !== file.id) conflicts.add(file.name);
    names.set(name, file.id);
    if (!allowed.has(file.id)) {
      unavailable++;
      continue;
    }
    if (ids.has(file.id)) {
      repeated++;
      continue;
    }
    ids.add(file.id);
    if (file.reused) reused++;
    const parts = /^(.*?)(\d{1,8})\.jpe?g$/i.exec(name);
    if (parts) {
      const before = last.get(parts[1]);
      const n = Number(parts[2]);
      if (before !== undefined && n > before + 1) gaps.push(file.name);
      last.set(parts[1], n);
    }
  }
  return { ids: [...ids], repeated, reused, unavailable, conflicts: [...conflicts], gaps };
}

export function replaceAt(order: string[], oldId: string, newId: string) {
  if (!order.includes(oldId) || order.includes(newId)) return order;
  return order.map((id) => (id === oldId ? newId : id));
}
