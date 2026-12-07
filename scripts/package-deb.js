const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { desktopName, name, productName, version } = require('../package.json');

const project = path.join(__dirname, '..');
const dist = path.join(project, 'dist');
const dependencies = [
  'libasound2t64 | libasound2', 'libatk-bridge2.0-0t64 | libatk-bridge2.0-0',
  'libdrm2', 'libgbm1', 'libgtk-3-0t64 | libgtk-3-0', 'libnotify4', 'libnss3',
  'libx11-xcb1', 'libxcb-dri3-0', 'libxkbcommon0', 'libxss1', 'xdg-utils',
];

async function packageDeb() {
  const staging = await fs.mkdtemp(path.join(dist, '.deb-'));
  try {
    const control = path.join(staging, 'DEBIAN');
    const lib = path.join(staging, 'usr/lib', name);
    const bin = path.join(staging, 'usr/bin');
    const applications = path.join(staging, 'usr/share/applications');
    const iconPath = `usr/share/icons/hicolor/512x512/apps/${name}.png`;
    const stagedIcon = path.join(staging, iconPath);
    await Promise.all([control, lib, bin, applications, path.dirname(stagedIcon)]
      .map((directory) => fs.mkdir(directory, { recursive: true })));
    await Promise.all([
      fs.cp(path.join(dist, 'linux-unpacked'), lib, { recursive: true }),
      fs.copyFile(path.join(project, 'assets/icons/hexdisc.png'), stagedIcon),
      fs.symlink(`../lib/${name}/${name}`, path.join(bin, name)),
      fs.writeFile(path.join(control, 'control'), [
        `Package: ${name}`, `Version: ${version}`, 'Architecture: amd64',
        'Section: utils', 'Priority: optional', `Maintainer: ${productName}`,
        `Depends: ${dependencies.join(', ')}`, 'Description: Read-only disk space analyzer', '',
      ].join('\n')),
      fs.writeFile(path.join(applications, desktopName), [
        '[Desktop Entry]', 'Type=Application', `Name=${productName}`, 'Comment=Analizador de espacio en disco',
        `Exec=${name}`, `Icon=/${iconPath}`, 'Terminal=false', 'Categories=Utility;System;',
        `StartupWMClass=${path.basename(desktopName, '.desktop')}`, '',
      ].join('\n')),
    ]);
    await fs.chmod(staging, 0o755);
    execFileSync('dpkg-deb', ['--build', '--root-owner-group', staging,
      path.join(dist, `${name}_${version}_amd64.deb`)], { stdio: 'inherit' });
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
}

packageDeb().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
