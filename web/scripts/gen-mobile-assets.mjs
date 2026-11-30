// Generates the Android launcher icons and splash screens from the DoneLog
// mark (same geometry as components/Brand.tsx). Run from web/:
//   node scripts/gen-mobile-assets.mjs
// Outputs straight into android/app/src/main/res/, plus the SVGs in assets/
// so the art can be regenerated without re-deriving the shapes.
import sharp from 'sharp';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RES = join(ROOT, 'android/app/src/main/res');
const SRC = join(ROOT, 'assets');

const INK = '#07080B';
const TEXT = '#F3F5F9';

// The mark, drawn in its native 64×64 space.
const markGlyph = (stroke) => `
  <g fill="none" stroke="${TEXT}" stroke-linecap="round" stroke-linejoin="round">
    <rect x="9" y="9" width="46" height="46" rx="13" stroke-width="${5 * stroke}" />
    <path d="M19 32l9 9 15-17" stroke-width="${6.5 * stroke}" />
    <path d="M32 46h12" stroke-width="${6.5 * stroke}" />
  </g>`;

/** Glyph centred in a `size` square, occupying `coverage` of it. */
const glyphAt = (size, coverage, stroke = 1) => {
  const s = (size * coverage) / 64;
  const t = (size - 64 * s) / 2;
  return `<g transform="translate(${t} ${t}) scale(${s})">${markGlyph(stroke)}</g>`;
};

const launcherIcon = (size) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <rect width="${size}" height="${size}" rx="${size * 0.225}" fill="${INK}" />
  ${glyphAt(size, 0.72)}
</svg>`;

const roundIcon = (size) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <clipPath id="c"><circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" /></clipPath>
  <g clip-path="url(#c)">
    <rect width="${size}" height="${size}" fill="${INK}" />
    ${glyphAt(size, 0.66)}
  </g>
</svg>`;

// Adaptive foreground: transparent, glyph inside the 66% safe zone.
const adaptiveForeground = (size) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  ${glyphAt(size, 0.56)}
</svg>`;

const splash = (w, h) => {
  const s = Math.min(w, h);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs>
    <radialGradient id="bg" cx="50%" cy="42%" r="70%">
      <stop offset="0" stop-color="#10131A" />
      <stop offset="1" stop-color="${INK}" />
    </radialGradient>
  </defs>
  <rect width="${w}" height="${h}" fill="url(#bg)" />
  <g transform="translate(${(w - s * 0.3) / 2} ${(h - s * 0.3) / 2})">
    <rect width="${s * 0.3}" height="${s * 0.3}" rx="${s * 0.3 * 0.225}" fill="${INK}" />
    ${glyphAt(s * 0.3, 0.72)}
  </g>
</svg>`;
};

const png = (svg, w, h, out) =>
  sharp(Buffer.from(svg))
    .resize(w, h, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png({ compressionLevel: 9 })
    .toFile(out);

const DENSITIES = [
  ['mdpi', 1],
  ['hdpi', 1.5],
  ['xhdpi', 2],
  ['xxhdpi', 3],
  ['xxxhdpi', 4],
];

const SPLASH_PORTRAIT = { mdpi: [320, 480], hdpi: [480, 800], xhdpi: [720, 1280], xxhdpi: [960, 1600], xxxhdpi: [1280, 1920] };

async function main() {
  await mkdir(SRC, { recursive: true });
  await writeFile(join(SRC, 'icon.svg'), launcherIcon(1024));
  await writeFile(join(SRC, 'splash.svg'), splash(1280, 1920));

  for (const [density, scale] of DENSITIES) {
    const dir = join(RES, `mipmap-${density}`);
    await mkdir(dir, { recursive: true });
    const icon = Math.round(48 * scale);
    await png(launcherIcon(icon), icon, icon, join(dir, 'ic_launcher.png'));
    await png(roundIcon(icon), icon, icon, join(dir, 'ic_launcher_round.png'));
    const fg = Math.round(108 * scale);
    await png(adaptiveForeground(fg), fg, fg, join(dir, 'ic_launcher_foreground.png'));

    const [pw, ph] = SPLASH_PORTRAIT[density];
    const portDir = join(RES, `drawable-port-${density}`);
    const landDir = join(RES, `drawable-land-${density}`);
    await mkdir(portDir, { recursive: true });
    await mkdir(landDir, { recursive: true });
    await png(splash(pw, ph), pw, ph, join(portDir, 'splash.png'));
    await png(splash(ph, pw), ph, pw, join(landDir, 'splash.png'));
  }

  // Unqualified fallback drawable (used when no orientation qualifier matches).
  await png(splash(1280, 1920), 1280, 1920, join(RES, 'drawable/splash.png'));

  console.log('icons + splash written to', RES);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
