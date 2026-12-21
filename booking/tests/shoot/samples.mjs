// Draw deterministic test files. No personal photos, location metadata or external media.
import sharp from "sharp";
export async function samples() {
  const tree = (x, y, s) => `<g transform="translate(${x} ${y}) scale(${s})">
    <circle cx="12" cy="15" r="44" fill="#263428" opacity=".45"/>
    <circle r="44" fill="#31594b"/><circle cx="-8" cy="-7" r="35" fill="#548064"/>
    <circle cx="-16" cy="-14" r="22" fill="#779363"/></g>`;
  const roof = (x, y) => `<g transform="translate(${x} ${y})">
    <rect width="205" height="146" fill="#243639" opacity=".5"/>
    <rect x="-15" y="-12" width="196" height="142" fill="#884d36"/>
    <path d="M-15 -12H181L140 58H30Z" fill="#d89262"/>
    <path d="M-15 130H181L140 58H30Z" fill="#ae6648"/>
    <path d="M60 130v81" stroke="#eee5d9" stroke-width="35"/></g>`;
  const overhead = `<rect width="1200" height="800" fill="#94ad75"/>
    <path d="M0 350h1200" stroke="#d4c7b3" stroke-width="130"/><path d="M0 350h1200" stroke="#6e7877" stroke-width="96"/>
    <path d="M0 350h1200" stroke="#fff3ba" stroke-width="4" stroke-dasharray="33 18"/>
    ${[0, 1, 2, 3].map((n) => roof(60 + 300 * n, 90) + roof(40 + 300 * n, 510) + tree(248 + 300 * n, 195, 1.3) + tree(239 + 300 * n, 564, 1.5) + tree(165 + 300 * n, 723, 0.9)).join("")}
    ${Array.from({ length: 19 }, (_, i) => tree(i * 70, 18 + 24 * (i % 2), 1.2)).join("")}`;
  const outside = `<rect width="1200" height="800" fill="#a7ccda"/>
    <rect y="530" width="1200" height="270" fill="#90a677"/><path fill="#d9cbbb" d="M548 575L403 800h345L648 575Z"/>
    <rect x="168" y="275" width="860" height="320" fill="#eee4cc"/>
    <path fill="#35494f" d="M92 315L255 94H943L1110 315Z"/>
    <path fill="#f7f0d9" d="M388 318L600 122L812 318V594H388Z"/>
    <path fill="none" stroke="#36444a" stroke-width="28" d="M355 333L600 106L845 333"/>
    <rect x="530" y="365" width="140" height="230" fill="#9d492e"/>
    ${[218, 413, 695, 859].map((x) => `<rect x="${x}" y="367" width="96" height="151" fill="#466771" stroke="#fff" stroke-width="12"/><path stroke="white" stroke-width="6" d="M${x} 433h96M${x + 48} 367v150"/>`).join("")}
    ${tree(118, 464, 3.6) + tree(1056, 447, 4.7) + tree(362, 580, 1.8) + tree(824, 580, 1.4)}`;
  const room = (kitchen) => `<rect width="1200" height="800" fill="#f2dfc3"/>
    <path d="M0 800L280 553H910L1200 800Z" fill="#bc906a"/>
    <path d="M0 0L280 155V553L0 800Z" fill="#d8bda1"/>
    <path d="M1200 0L910 155V553L1200 800Z" fill="#c69b73"/>
    <path d="M0 0H1200L910 155H280Z" fill="#fcf5e9"/>
    <rect x="430" y="188" width="327" height="365" fill="#a5bfc2" stroke="#fffdf4" stroke-width="16"/>
    <path stroke="white" stroke-width="8" d="M595 189v360M430 318h327"/>
    ${
      kitchen
        ? `<rect x="110" y="421" width="959" height="198" fill="#496665"/><rect x="90" y="407" width="991" height="24" fill="white"/>
    <rect x="380" y="554" width="443" height="190" fill="#bb7048"/><path d="M350 570L403 502H817L855 570Z" fill="#f3ede4"/>`
        : `<rect x="180" y="317" width="172" height="250" fill="#573b2e"/>
    <path d="M390 778L500 584H695L795 778Z" fill="#8d4c37"/>`
    }
    <path d="M595 0v120" stroke="#493c32" stroke-width="6"/><circle cx="595" cy="134" r="48" fill="#fff5d6"/>`;
  const data = await Promise.all(
    [outside, room(false), room(true), overhead].map((scene) =>
      sharp(
        Buffer.from(
          `<svg xmlns="http://www.w3.org/2000/svg" width="2400" height="1600" viewBox="0 0 1200 800">${scene}</svg>`,
        ),
      )
        .jpeg({ quality: 94 })
        .toBuffer(),
    ),
  );
  data.push(await sharp(data[3]).withMetadata({ orientation: 6 }).jpeg({ quality: 94 }).toBuffer());
  return data;
}

export function plan() {
  const content = "3 w 55 65 360 290 re S 55 202 m 206 202 l 206 355 l S 300 65 m 300 185 l 415 185 l S";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 480 420] /Contents 4 0 R /Resources << >> >>",
    "<< /Length " + content.length + " >>\nstream\n" + content + "\nendstream",
  ];
  let pdf = "%PDF-1.4\n",
    xref = "xref\n0 5\n0000000000 65535 f \n";
  objects.forEach((obj, i) => {
    xref += String(pdf.length).padStart(10, "0") + " 00000 n \n";
    pdf += i + 1 + " 0 obj\n" + obj + "\nendobj\n";
  });
  return pdf + xref + "trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n" + pdf.length + "\n%%EOF";
}
