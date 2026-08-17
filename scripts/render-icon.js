const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');

app.whenReady().then(async () => {
  const window = new BrowserWindow({
    width: 256,
    height: 256,
    frame: false,
    show: false,
    transparent: true,
    webPreferences: { offscreen: true },
  });
  const svgPath = path.join(__dirname, '..', 'assets', 'brand-mark.svg');
  await window.loadFile(svgPath);
  await new Promise((resolve) => setTimeout(resolve, 300));
  const image = await window.webContents.capturePage();
  await fs.writeFile(path.join(__dirname, '..', 'assets', 'icon.png'), image.toPNG());
  window.close();
  app.quit();
});
