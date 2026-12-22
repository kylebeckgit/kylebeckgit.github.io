/** Readme and installers packed with a generated theme. US spelling. */

import { safeThemeFolderName } from './palette.js';

export function packageNames(themeName) {
  const folder = safeThemeFolderName(themeName);
  const outer = `Kyle Beck - Zebra 3 Theme - ${folder}`;
  return { folder, outer };
}

export function readmeText(themeName, description) {
  const { folder } = packageNames(themeName);
  return `${folder}
A color theme for u-he Zebra 3.

${description ? `Description: ${description}\n\n` : ''}Installing
1. Close any open Zebra 3 windows.
2. Run "Install for Mac.command" or "Install for Windows.bat".
   Or copy the folder inside Themes into Zebra's Themes folder:
   macOS: /Library/Application Support/u-he/Themes/
   Windows: Documents\\u-he\\Zebra3.data\\Support\\Themes\\
   Linux: ~/.u-he/Zebra3/Support/Themes/
3. Open Zebra 3, click the cog at the top right, then the wrench, and choose ${folder} under Default Skin.
4. Close the Zebra window and open it again. Until you do, some graphics, mostly the filter curves, keep the old colors.

This changes colors, materials, lettering, and knob and panel color. It does not change the layout.
The graphics started as Tau Ceti Hull, recolored.

To remove the theme, delete its folder. Zebra goes back to its own default.

Zebra, Zebra 3 and u-he are trademarks of Heckmann Audio GmbH. Not affiliated with or endorsed by u-he.
`;
}

export function macInstaller(themeName) {
  const { folder } = packageNames(themeName);
  return `#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
DEST="/Library/Application Support/u-he/Themes"
STAGE="$DEST/${folder}.new"
mkdir -p "$DEST"
rm -rf "$STAGE"
cp -R "Themes/${folder}" "$STAGE"
rm -rf "$DEST/${folder}"
mv "$STAGE" "$DEST/${folder}"
echo "Copied ${folder} to $DEST"
echo "Open Zebra 3, click the cog, then the wrench, and choose it under Default Skin."
echo "Close the Zebra window and open it again."
`;
}

export function windowsInstaller(themeName) {
  const { folder } = packageNames(themeName);
  const lines = [
    '@echo off',
    'cd /d "%~dp0"',
    'set "DEST=%USERPROFILE%\\Documents\\u-he\\Zebra3.data\\Support\\Themes"',
    'if not exist "%DEST%" mkdir "%DEST%"',
    `set "STAGE=%DEST%\\${folder}.new"`,
    'if exist "%STAGE%" rmdir /s /q "%STAGE%"',
    `xcopy /E /I /Y "Themes\\${folder}" "%STAGE%\\"`,
    'if errorlevel 1 (',
    '  echo Copy failed.',
    '  if exist "%STAGE%" rmdir /s /q "%STAGE%"',
    '  exit /b 1',
    ')',
    `if exist "%DEST%\\${folder}" rmdir /s /q "%DEST%\\${folder}"`,
    `ren "%STAGE%" "${folder}"`,
    `echo Copied ${folder} to %DEST%`,
    'echo Open Zebra 3, click the cog, then the wrench, and choose it under Default Skin.',
    'echo Close the Zebra window and open it again.',
    '',
  ];
  return lines.join('\r\n');
}
