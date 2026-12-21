// Pixel coordinates always refer to the EXIF-oriented, full-size JPEG.
export type Point = { x: number; y: number };
// Keep the selected pixel solid even when a JPEG antialiases the sharp apex.
export const tipRadius = 2;
export function arrow({ x, y }: Point, width: number, height: number) {
  const scale = Math.min(width, height) / 1000;
  // Aim toward the nearest corner so the shaft stays inside the frame.
  const dx = x < width / 2 ? 1 : -1;
  const dy = y < height / 2 ? 1 : -1;
  const points = [
    [0, 0],
    [18, 76],
    [32, 48],
    [118, 134],
    [134, 118],
    [48, 32],
    [76, 18],
  ];
  return {
    points: points.map(([a, b]) => [x + dx * a * scale, y + dy * b * scale].join(",")).join(" "),
    fill: "#ee391e",
    stroke: "#ffffff",
    strokeWidth: 5 * scale,
  };
}
