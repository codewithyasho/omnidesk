const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const electronDir = path.join(__dirname, '..', 'desktop', 'node_modules', 'electron');
const pathTxt = path.join(electronDir, 'path.txt');
const installScript = path.join(electronDir, 'install.js');

if (!fs.existsSync(installScript)) {
  console.error('Electron package not found. Run `npm install --prefix desktop` first.');
  process.exit(1);
}

let hasBinary = false;
if (fs.existsSync(pathTxt)) {
  const relBin = fs.readFileSync(pathTxt, 'utf8').trim();
  hasBinary = fs.existsSync(path.join(electronDir, 'dist', relBin));
}

if (!hasBinary) {
  console.log('Downloading Electron runtime binary...');
  execFileSync(process.execPath, [installScript], { stdio: 'inherit' });
} else {
  console.log('Electron runtime binary is ready.');
}
