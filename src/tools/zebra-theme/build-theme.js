/** Build an installable Zebra 3 theme zip from the Tau Ceti base and a palette. */

import { applyPalette, readColours } from './apply.js';
import { checkTheme } from './contrast.js';
import { CHIP_FILES, bindChipGraphics, bindLiveSurfaces, chipColourName, chipPlate, recolorSvg } from './graphics.js';
import { macInstaller, packageNames, readmeText, windowsInstaller } from './pack.js';
import { zipFiles } from './zip.js';

const textEncoder = new TextEncoder();

function decode(bytes) {
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

/**
 * @param {{ path: string, data: Uint8Array }[]} baseFiles paths relative to the theme root
 * @param {{ colors: Record<string, string>, mod_families?: Record<string, string>, theme_name: string, description?: string }} palette
 */
export async function buildThemeZip(baseFiles, palette) {
  const scriptFile = baseFiles.find((file) => file.path.replaceAll('\\', '/') === 'Scripts/Zebra3.txt');
  if (!scriptFile) throw new Error('Base theme is missing Scripts/Zebra3.txt.');
  const original = decode(scriptFile.data);
  const applied = applyPalette(original, palette);
  const script = bindLiveSurfaces(bindChipGraphics(applied.text));
  const written = readColours(script);
  const report = checkTheme(written);
  if (!report.ok) {
    const failed = report.rows.filter((row) => !row.ok).map((row) => row.check);
    throw new Error(`Refusing a theme that fails the readability checks (${failed.join(', ') || 'color vision'}).`);
  }

  const { folder, outer } = packageNames(palette.theme_name);
  const root = `${outer}/`;
  const themeRoot = `${root}Themes/${folder}/`;
  const files = [];
  const pushText = (name, text, mode) => {
    files.push({ name, data: textEncoder.encode(text), mode });
  };
  pushText(`${root}README.txt`, readmeText(palette.theme_name, palette.description || palette.mood || ''));
  pushText(`${root}Install for Mac.command`, macInstaller(palette.theme_name), 0o100755);
  pushText(`${root}Install for Windows.bat`, windowsInstaller(palette.theme_name));

  for (const file of baseFiles) {
    const rel = file.path.replaceAll('\\', '/');
    if (rel.endsWith('/') || rel.includes('..')) continue;
    let data = file.data;
    if (rel === 'Scripts/Zebra3.txt') data = textEncoder.encode(script);
    else if (rel.toLowerCase().endsWith('.svg')) {
      const text = decode(file.data);
      const next = recolorSvg(rel, text, written);
      if (next !== text) data = textEncoder.encode(next);
    }
    files.push({ name: `${themeRoot}${rel}`, data });
  }
  for (const name of CHIP_FILES) {
    const colour = written[chipColourName(name)] || '333333ff';
    files.push({ name: `${themeRoot}Images/Modulators/${name}`, data: textEncoder.encode(chipPlate(colour)) });
  }
  const zip = await zipFiles(files);
  const safe = folder.replace(/[^\w.-]+/g, '-').replace(/-+/g, '-');
  return {
    zip,
    filename: `Zebra3-Theme-${safe}.zip`,
    folder,
    outer,
    changes: applied.changes.length,
    report,
  };
}
