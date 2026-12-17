// Local-only scene suggestion. The same floor, wall finishes and light often
// recur at different horizontal positions when the camera crosses a room.
export function signature(pixels: Uint8ClampedArray, w: number, h: number) {
  const bins = new Float32Array(3 * 144);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4,
        r = pixels[i],
        g = pixels[i + 1],
        b = pixels[i + 2];
      const band = Math.min(2, Math.floor((3 * y) / h)) * 144;
      const light = Math.floor((r + 2 * g + b) / 128);
      const chroma = (n: number) => (n < -22 ? 0 : n < -7 ? 1 : n < 7 ? 2 : n < 22 ? 3 : 4);
      bins[band + light * 5 + chroma(r - b)]++;
      bins[band + 40 + light * 5 + chroma(g - b)]++;
      if (x && y) {
        const dx = Math.abs(g - pixels[i - 3]),
          dy = Math.abs(g - pixels[i - 4 * w + 1]);
        bins[
          band + 80 + Math.min(7, Math.floor((dx + dy) / 10)) * 3 + (dx > 2 * dy ? 0 : dy > 2 * dx ? 1 : 2)
        ]++;
      }
      bins[band + 104 + Math.floor(r / 64) * 8 + Math.floor(g / 64) * 2 + Math.floor(b / 128)]++;
    }
  const total = bins.reduce((a, b) => a + b, 0);
  return bins.map((v) => Math.sqrt(v / total));
}
export type Scene = { id: string; features: Float32Array };
export function similarity(a: Scene, b: Scene) {
  let match = 0;
  for (let i = 0; i < a.features.length; i++) match += a.features[i] * b.features[i];
  return match;
}
export function roomGroups(scenes: Scene[], anchor?: string) {
  const groups: string[][] = [];
  const used = new Set<string>();
  for (const a of scenes) {
    if (used.has(a.id) || (anchor && a.id !== anchor)) continue;
    const candidates = scenes
      .filter((b) => !used.has(b.id) && b.id !== a.id)
      .map((b) => ({ b, score: similarity(a, b) }))
      .filter((p) => p.score >= 0.85)
      .sort((x, y) => y.score - x.score);
    const group = [a];
    for (const { b } of candidates) {
      if (group.length === 5) break;
      if (group.every((g) => similarity(g, b) >= 0.81)) group.push(b);
    }
    if (group.length < 2) continue;
    for (const s of group) used.add(s.id);
    groups.push(group.map((s) => s.id));
  }
  return groups.sort((a, b) => b.length - a.length);
}
