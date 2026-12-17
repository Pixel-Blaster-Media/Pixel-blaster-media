// Tiny, font-independent letter paths for fixed disclosure text. Serverless
// runtimes can have Sharp/libvips but no installed fonts. Keep the label painted
// into the JPEG rather than relying on a caption or a browser overlay.
const glyphs: Record<string, string> = {
  P: "11110/10001/10001/11110/10000/10000/10000",
  A: "01110/10001/10001/11111/10001/10001/10001",
  I: "111/010/010/010/010/010/111",
  a: "00000/00000/01110/00001/01111/10001/01111",
  d: "00001/00001/01111/10001/10001/10001/01111",
  e: "00000/00000/01110/10001/11111/10000/01111",
  g: "00000/01111/10001/10001/01111/00001/11110",
  h: "10000/10000/10110/11001/10001/10001/10001",
  i: "1/0/1/1/1/1/1",
  l: "10/10/10/10/10/10/01",
  r: "0000/0000/1011/1100/1000/1000/1000",
  s: "00000/00000/01111/10000/01110/00001/11110",
  t: "0100/0100/1111/0100/0100/0100/0011",
  u: "00000/00000/10001/10001/10001/10011/01101",
  v: "00000/00000/10001/10001/10001/01010/00100",
  w: "00000/00000/10001/10001/10101/10101/01010",
  y: "00000/10001/10001/10001/01111/00001/11110",
};

export function photoDisclosureMark(label: "Preview" | "virtually staged" | "AI edited" | "digitally altered twilight", imageWidth: number) {
  const scale = Math.max(1, Math.round(imageWidth * 0.0085 / 7));
  const padding = scale * 3;
  const height = 7 * scale + padding * 2;
  let left = padding;
  const paths: string[] = [];
  for (const letter of label) {
    if (letter === " ") {
      left += 3 * scale;
      continue;
    }
    const glyph = glyphs[letter].split("/");
    for (const [row, grid] of glyph.entries()) {
      for (const [column, pixel] of [...grid].entries()) {
        if (pixel === "1") {
          const x = left + column * scale;
          const y = padding + row * scale;
          paths.push(`M${x} ${y}h${scale}v${scale}h-${scale}z`);
        }
      }
    }
    left += (glyph[0].length + 1) * scale;
  }
  const width = left + padding - scale;
  return {
    width, height, svg: Buffer.from(`<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg"><rect width="${width}" height="${height}" rx="${scale * 2}" fill="black" fill-opacity=".65"/><path fill="white" d="${paths.join("")}"/></svg>`),
  };
}
