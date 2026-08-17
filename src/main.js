const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { spawn } = require('node:child_process');
const { JsonStore } = require('./store');
const { cleanTitle, findSteamCover, scanComputer, stableId } = require('./scanner');

let mainWindow;
let store;
let scanInProgress = false;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1050,
    minHeight: 680,
    backgroundColor: '#1e1f22',
    show: process.env.UNIVERSELIB_TEST !== '1',
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    title: 'UniverseLib',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
      offscreen: process.env.UNIVERSELIB_TEST === '1',
    },
  });
  mainWindow.loadFile(path.join(__dirname, 'index.html'));
}

async function iconFor(executablePath) {
  if (!executablePath) return '';
  try {
    const icon = await app.getFileIcon(executablePath, { size: 'large' });
    return icon.toDataURL();
  } catch {
    return '';
  }
}

async function imageDataUrl(imagePath) {
  if (!imagePath) return '';
  try {
    const extension = path.extname(imagePath).toLowerCase();
    const mime = extension === '.png' ? 'image/png' : 'image/jpeg';
    const image = await fs.readFile(imagePath);
    return `data:${mime};base64,${image.toString('base64')}`;
  } catch {
    return '';
  }
}

async function coverFor(game) {
  let coverPath = game.coverPath || '';
  const steamId = game.id?.match(/^steam-(\d+)$/)?.[1];
  if (!coverPath && steamId) coverPath = await findSteamCover(steamId);
  return imageDataUrl(coverPath);
}

function gamePathKey(game) {
  return (game.executablePath || game.launchTarget || game.installDir || game.id).toLowerCase();
}

async function enrichGame(game) {
  const [iconDataUrl, coverDataUrl] = await Promise.all([
    iconFor(game.executablePath),
    coverFor(game),
  ]);
  return {
    addedAt: new Date().toISOString(),
    launches: 0,
    lastPlayed: null,
    favorite: false,
    iconDataUrl,
    coverDataUrl,
    ...game,
  };
}

async function hydrateArtwork() {
  return store.update(async (state) => {
    for (const game of state.games) {
      if (!game.coverDataUrl) game.coverDataUrl = await coverFor(game);
    }
  });
}

async function mergeScanResults(results) {
  return store.update(async (state) => {
    const gamesByKey = new Map(state.games.map((game) => [gamePathKey(game), game]));
    const ignored = new Set(state.ignoredPaths.map((item) => item.toLowerCase()));

    for (const scanned of results.games) {
      const key = gamePathKey(scanned);
      const existing = gamesByKey.get(key);
      if (existing) Object.assign(existing, scanned, {
        iconDataUrl: existing.iconDataUrl || await iconFor(scanned.executablePath),
        coverDataUrl: existing.coverDataUrl || await coverFor(scanned),
      });
      else {
        const game = await enrichGame(scanned);
        state.games.push(game);
        gamesByKey.set(key, game);
      }
    }

    const candidateMap = new Map(state.candidates.map((game) => [gamePathKey(game), game]));
    const nextCandidates = [];
    for (const scanned of results.candidates) {
      const key = gamePathKey(scanned);
      if (gamesByKey.has(key) || ignored.has(key)) continue;
      const existing = candidateMap.get(key);
      if (existing) {
        Object.assign(existing, scanned, { iconDataUrl: existing.iconDataUrl || await iconFor(scanned.executablePath) });
        nextCandidates.push(existing);
      } else nextCandidates.push(await enrichGame(scanned));
    }

    state.candidates = nextCandidates;
    state.scanRoots = [...new Set([...state.scanRoots, ...results.roots])];
    state.lastScanAt = new Date().toISOString();
  });
}

async function validateExe(executablePath) {
  if (!executablePath || path.extname(executablePath).toLowerCase() !== '.exe') {
    throw new Error('Выберите исполняемый файл с расширением .exe');
  }
  const stat = await fs.stat(executablePath).catch(() => null);
  if (!stat?.isFile()) throw new Error('Указанный файл не найден');
}

app.whenReady().then(async () => {
  store = new JsonStore(path.join(app.getPath('userData'), 'library.json'));
  await store.load();
  await hydrateArtwork();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

ipcMain.handle('library:get', () => store.snapshot());

ipcMain.handle('library:scan', async () => {
  if (scanInProgress) throw new Error('Сканирование уже выполняется');
  scanInProgress = true;
  try {
    const state = store.snapshot();
    const results = await scanComputer(state.scanRoots, (message) => {
      mainWindow?.webContents.send('scan:progress', message);
    });
    return await mergeScanResults(results);
  } finally {
    scanInProgress = false;
  }
});

ipcMain.handle('dialog:choose-exe', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Выберите исполняемый файл игры',
    properties: ['openFile'],
    filters: [{ name: 'Приложения Windows', extensions: ['exe'] }],
  });
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle('dialog:choose-folder', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Добавьте папку для поиска игр',
    properties: ['openDirectory'],
  });
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle('game:inspect', async (_event, executablePath) => {
  await validateExe(executablePath);
  const parentName = path.basename(path.dirname(executablePath));
  return {
    executablePath,
    title: cleanTitle(parentName.length > 2 ? parentName : path.basename(executablePath)),
    iconDataUrl: await iconFor(executablePath),
  };
});

ipcMain.handle('game:add-manual', async (_event, data) => {
  await validateExe(data.executablePath);
  const key = data.executablePath.toLowerCase();
  let added;
  await store.update(async (state) => {
    const duplicate = state.games.find((game) => gamePathKey(game) === key);
    if (duplicate) throw new Error('Эта игра уже есть в библиотеке');
    added = await enrichGame({
      id: `manual-${stableId(data.executablePath)}`,
      title: data.title?.trim() || cleanTitle(path.basename(data.executablePath)),
      source: 'Добавлена вручную',
      executablePath: data.executablePath,
      launchTarget: data.executablePath,
      installDir: path.dirname(data.executablePath),
      confidence: 100,
      reasons: ['Добавлена пользователем'],
      detectedBy: 'manual',
    });
    if (data.iconDataUrl) added.iconDataUrl = data.iconDataUrl;
    state.games.push(added);
    state.candidates = state.candidates.filter((candidate) => gamePathKey(candidate) !== key);
  });
  return added;
});

ipcMain.handle('candidate:accept', async (_event, id) => store.update((state) => {
  const index = state.candidates.findIndex((candidate) => candidate.id === id);
  if (index < 0) return;
  const [game] = state.candidates.splice(index, 1);
  game.addedAt = new Date().toISOString();
  state.games.push(game);
}));

ipcMain.handle('candidate:ignore', async (_event, id) => store.update((state) => {
  const index = state.candidates.findIndex((candidate) => candidate.id === id);
  if (index < 0) return;
  const [candidate] = state.candidates.splice(index, 1);
  state.ignoredPaths.push(gamePathKey(candidate));
}));

ipcMain.handle('root:add', async (_event, root) => store.update((state) => {
  if (root && !state.scanRoots.some((item) => item.toLowerCase() === root.toLowerCase())) state.scanRoots.push(root);
}));

ipcMain.handle('game:update', async (_event, id, updates) => store.update((state) => {
  const game = state.games.find((item) => item.id === id);
  if (!game) return;
  if (typeof updates.title === 'string' && updates.title.trim()) game.title = updates.title.trim();
  if (typeof updates.favorite === 'boolean') game.favorite = updates.favorite;
}));

ipcMain.handle('game:remove', async (_event, id) => store.update((state) => {
  state.games = state.games.filter((game) => game.id !== id);
}));

ipcMain.handle('game:open-folder', async (_event, id) => {
  const game = store.snapshot().games.find((item) => item.id === id);
  if (!game) throw new Error('Игра не найдена');
  const result = await shell.openPath(game.installDir || path.dirname(game.executablePath));
  if (result) throw new Error(result);
});

ipcMain.handle('game:launch', async (_event, id) => {
  const game = store.snapshot().games.find((item) => item.id === id);
  if (!game) throw new Error('Игра не найдена');

  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(game.launchTarget)) {
    await shell.openExternal(game.launchTarget);
  } else {
    await validateExe(game.executablePath);
    const child = spawn(game.executablePath, [], {
      cwd: game.installDir || path.dirname(game.executablePath),
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    child.unref();
  }

  await store.update((state) => {
    const current = state.games.find((item) => item.id === id);
    if (current) {
      current.launches = (current.launches || 0) + 1;
      current.lastPlayed = new Date().toISOString();
    }
  });
  return true;
});
