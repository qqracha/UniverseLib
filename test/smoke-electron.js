const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');

app.setPath('userData', path.join(os.tmpdir(), 'universelib-smoke-test'));

ipcMain.handle('library:get', () => ({
  games: [
    { id: 'sample-1', title: 'Getting Over It', source: 'Локальная', executablePath: 'C:\\Users\\Player\\Documents\\My Games\\Getting Over It\\GettingOverIt.exe', confidence: 77, launches: 4, favorite: true },
    { id: 'sample-2', title: 'The Witcher 2', source: 'Добавлена вручную', executablePath: 'C:\\The Witcher 2 (ReBuild)\\LAUNCHER.EXE', confidence: 93, launches: 2 },
    { id: 'sample-3', title: 'Counter-Strike 2', source: 'Steam', executablePath: 'D:\\SteamLibrary\\steamapps\\common\\Counter-Strike Global Offensive\\game\\bin\\win64\\cs2.exe', confidence: 100, launches: 12 },
    { id: 'sample-4', title: 'Tom Clancy\'s Rainbow Six Siege', source: 'Ubisoft', executablePath: 'C:\\Program Files (x86)\\Ubisoft\\games\\Rainbow Six Siege\\RainbowSix.exe', confidence: 59, launches: 0 },
  ], candidates: [], scanRoots: [], ignoredPaths: [], lastScanAt: null,
}));

app.whenReady().then(async () => {
  const window = new BrowserWindow({
    width: 1360,
    height: 850,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'src', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      offscreen: true,
      backgroundThrottling: false,
    },
  });
  const errors = [];
  window.webContents.on('console-message', (_event, level, message) => {
    if (level >= 2) errors.push(message);
  });
  await window.loadFile(path.join(__dirname, '..', 'src', 'index.html'));
  await window.webContents.executeJavaScript("localStorage.setItem('universelib-theme', 'dark'); document.documentElement.dataset.theme = 'dark'; document.querySelector('[data-layout=grid]')?.click()");
  await new Promise((resolve) => setTimeout(resolve, 700));
  const state = await window.webContents.executeJavaScript(`({
    title: document.title,
    brand: document.querySelector('.brand')?.textContent.replace(/\\s+/g, ' ').trim(),
    heading: document.querySelector('h1')?.textContent,
    hasManualLink: [...document.querySelectorAll('button')].some((b) => b.textContent.includes('Игра не нашлась?'))
  })`);
  const image = await window.webContents.capturePage();
  const qaDir = path.join(__dirname, '..', 'qa');
  await fs.mkdir(qaDir, { recursive: true });
  await fs.writeFile(path.join(qaDir, 'universelib-library.png'), image.toPNG());
  await window.webContents.executeJavaScript("document.querySelector('[data-layout=list]').click()");
  await new Promise((resolve) => setTimeout(resolve, 250));
  const list = await window.webContents.executeJavaScript(`({
    active: document.querySelector('[data-layout=list]')?.classList.contains('active'),
    hasListView: document.querySelector('.library-grid')?.classList.contains('list-view')
  })`);
  const listImage = await window.webContents.capturePage();
  await fs.writeFile(path.join(qaDir, 'universelib-list.png'), listImage.toPNG());
  await window.webContents.executeJavaScript("document.querySelector('[data-view=manual]').click()");
  await new Promise((resolve) => setTimeout(resolve, 250));
  const manual = await window.webContents.executeJavaScript(`({
    heading: document.querySelector('h1')?.textContent,
    hasExeInput: Boolean(document.querySelector('#manual-path')),
    hasSubmit: Boolean(document.querySelector('#manual-form button[type=submit]'))
  })`);
  const manualImage = await window.webContents.capturePage();
  await fs.writeFile(path.join(qaDir, 'universelib-manual-add.png'), manualImage.toPNG());
  await window.webContents.executeJavaScript("document.querySelector('#theme-toggle').click(); document.querySelector('[data-view=all]').click()");
  await new Promise((resolve) => setTimeout(resolve, 250));
  const lightImage = await window.webContents.capturePage();
  await fs.writeFile(path.join(qaDir, 'universelib-light.png'), lightImage.toPNG());
  const theme = await window.webContents.executeJavaScript("document.documentElement.dataset.theme");
  console.log(JSON.stringify({ state, list, manual, theme, errors }));
  await window.close();
  app.quit();
});
