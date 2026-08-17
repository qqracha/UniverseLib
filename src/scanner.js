const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const crypto = require('node:crypto');

const execFileAsync = promisify(execFile);

const EXCLUDED_EXE = /(?:unins\d*|uninstall|setup|install|update|updater|crash(?:pad|reporter)?|report|benchmark|config|diagnostic|support|redist|vcredist|dxsetup|unitycrashhandler|cefprocess|helper|service|launcherhelper|notification|overlay|webhelper|bootstrapper|ubisoftconnect|upc|steam|epicgameslauncher|eadesktop|galaxyclient)\.exe$/i;
const GAME_SIGNAL = /(?:steam_api(?:64)?\.dll|unityplayer\.dll|gameassembly\.dll|unrealengine|ue4|ue5|bink2?w?64?\.dll|sdl2\.dll|fmod[^\\/]*\.dll|openal32\.dll|galaxy(?:64)?\.dll)/i;
const KNOWN_ROOT_NAMES = ['Games', 'Game', 'Portable Games', 'SteamLibrary', 'Epic Games', 'GOG Games', 'Ubisoft Games', 'EA Games', 'XboxGames'];
const STEAM_UTILITY = /(?:steamworks common redistributables|steamworks shared|steam linux runtime|proton \d|steamvr|dedicated server|source sdk|software development kit|soundtrack|obs studio|wallpaper[_ ]engine)/i;
const KNOWN_LAUNCHER_TITLE = /^(?:steam|ubisoft connect|ubisoft game launcher|ea app|epic games launcher|gog galaxy)$/i;
const TOP_LEVEL_EXCLUDED = /^(?:\$recycle\.bin|boot|documents and settings|msocache|oneDriveTemp|perflogs|program files(?: \(x86\))?|programdata|recovery|system volume information|users|windows|xampp|inetpub)$/i;

function stableId(value) {
  return crypto.createHash('sha1').update(value.toLowerCase()).digest('hex').slice(0, 16);
}

function cleanTitle(name) {
  return name
    .replace(/\.exe$/i, '')
    .replace(/(?:-win64-shipping|-win32-shipping|_win64|_win32|x64|x86)$/i, '')
    .replace(/\s*[._-]?v?\d+(?:[._-]\d+)+$/i, '')
    .replace(/[._-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (letter) => letter.toUpperCase())
    .replace(/'S\b/g, "'s");
}

function cleanShortcutTitle(name) {
  return cleanTitle(name)
    .replace(/\s*\((?:rebuild|репак|repack|ярлык|shortcut|x64|x86)\)\s*$/i, '')
    .trim();
}

function parseVdfValue(text, key) {
  const match = text.match(new RegExp(`"${key}"\\s+"([^"]*)"`, 'i'));
  return match?.[1]?.replace(/\\\\/g, '\\') ?? null;
}

function parseSteamLibraries(text) {
  const libraries = [];
  const regex = /"path"\s+"([^"]+)"/gi;
  let match;
  while ((match = regex.exec(text))) libraries.push(match[1].replace(/\\\\/g, '\\'));
  return libraries;
}

function isSteamUtility(title) {
  return STEAM_UTILITY.test(title);
}

function scoreExecutable(exePath, siblingNames = []) {
  const fileName = path.basename(exePath);
  if (EXCLUDED_EXE.test(fileName)) return { score: 0, reasons: ['Служебный исполняемый файл'] };

  const parent = path.basename(path.dirname(exePath));
  const normalizedExe = cleanTitle(fileName).toLowerCase();
  const normalizedParent = cleanTitle(parent).toLowerCase();
  let score = 24;
  const reasons = ['Исполняемый файл в игровой папке'];

  if (normalizedExe.length >= 3 && normalizedParent.includes(normalizedExe)) {
    score += 24;
    reasons.push('Название файла совпадает с папкой');
  }
  if (siblingNames.some((name) => GAME_SIGNAL.test(name))) {
    score += 35;
    reasons.push('Обнаружены библиотеки игрового движка');
  }
  if (siblingNames.some((name) => /(?:_data|content|engine|binaries)$/i.test(name))) {
    score += 18;
    reasons.push('Обнаружена структура игровых ресурсов');
  }
  if (/\b(?:game|play|client)\b/i.test(normalizedExe)) score += 8;
  if (/launcher/i.test(fileName)) score -= 10;

  return { score: Math.max(0, Math.min(100, score)), reasons };
}

async function exists(target) {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

async function findLikelyExe(folder, maxDepth = 3) {
  const results = [];
  async function walk(current, depth) {
    if (depth > maxDepth || results.length > 80) return;
    let entries;
    try {
      entries = await fs.readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    const siblingNames = entries.map((entry) => entry.name);
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isFile() && /\.exe$/i.test(entry.name)) {
        const assessment = scoreExecutable(fullPath, siblingNames);
        if (assessment.score > 0) results.push({ path: fullPath, ...assessment });
      } else if (entry.isDirectory() && !/(?:redist|redistributables|support|directx|dotnet|__installer|crashreport)/i.test(entry.name)) {
        await walk(fullPath, depth + 1);
      }
    }
  }
  await walk(folder, 0);
  return results.sort((a, b) => b.score - a.score || a.path.length - b.path.length)[0] ?? null;
}

async function queryRegistry(command) {
  try {
    const { stdout } = await execFileAsync('reg.exe', command, { windowsHide: true, maxBuffer: 8 * 1024 * 1024 });
    return stdout;
  } catch {
    return '';
  }
}

let steamRootsPromise;

async function findSteamRoots() {
  if (steamRootsPromise) return steamRootsPromise;
  steamRootsPromise = (async () => {
  const roots = new Map();
  const addRoot = (root) => {
    if (root) roots.set(path.normalize(root).toLowerCase(), path.normalize(root));
  };
  const output = await queryRegistry(['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath']);
  const match = output.match(/SteamPath\s+REG_\w+\s+(.+)/i);
  if (match) addRoot(match[1].trim());
  if (process.env['ProgramFiles(x86)']) addRoot(path.join(process.env['ProgramFiles(x86)'], 'Steam'));
  if (process.env.ProgramFiles) addRoot(path.join(process.env.ProgramFiles, 'Steam'));
    return [...roots.values()];
  })();
  return steamRootsPromise;
}

async function findSteamCover(appId) {
  if (!appId) return '';
  const fileNames = ['library_600x900.jpg', 'library_600x900.png'];
  for (const steamRoot of await findSteamRoots()) {
    const appCache = path.join(steamRoot, 'appcache', 'librarycache', String(appId));
    for (const fileName of fileNames) {
      const direct = path.join(appCache, fileName);
      if (await exists(direct)) return direct;
    }
    let entries = [];
    try { entries = await fs.readdir(appCache, { withFileTypes: true }); } catch {}
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      for (const fileName of fileNames) {
        const nested = path.join(appCache, entry.name, fileName);
        if (await exists(nested)) return nested;
      }
    }
  }
  return '';
}

async function findSteamLibraryRoots() {
  const libraries = new Map();
  for (const steamRoot of await findSteamRoots()) {
    if (!(await exists(steamRoot))) continue;
    libraries.set(path.normalize(steamRoot).toLowerCase(), path.normalize(steamRoot));
    try {
      const vdf = await fs.readFile(path.join(steamRoot, 'steamapps', 'libraryfolders.vdf'), 'utf8');
      for (const library of parseSteamLibraries(vdf)) libraries.set(path.normalize(library).toLowerCase(), path.normalize(library));
    } catch {}
  }
  return [...libraries.values()];
}

async function scanSteam(onProgress = () => {}) {
  const games = [];
  const seenAppIds = new Set();
  for (const libraryRoot of await findSteamLibraryRoots()) {
      const steamApps = path.join(libraryRoot, 'steamapps');
      let manifests = [];
      try {
        manifests = (await fs.readdir(steamApps)).filter((name) => /^appmanifest_\d+\.acf$/i.test(name));
      } catch {
        continue;
      }
      for (const manifest of manifests) {
        try {
          const text = await fs.readFile(path.join(steamApps, manifest), 'utf8');
          const appId = parseVdfValue(text, 'appid');
          const title = parseVdfValue(text, 'name');
          const installDirName = parseVdfValue(text, 'installdir');
          if (!appId || !title || !installDirName) continue;
          if (seenAppIds.has(appId) || isSteamUtility(title)) continue;
          const installDir = path.join(steamApps, 'common', installDirName);
          if (!(await exists(installDir))) continue;
          seenAppIds.add(appId);
          onProgress(`Steam · ${title}`);
          const executable = await findLikelyExe(installDir, 3);
          games.push({
            id: `steam-${appId}`,
            title,
            source: 'Steam',
            executablePath: executable?.path ?? '',
            launchTarget: `steam://rungameid/${appId}`,
            installDir,
            coverPath: await findSteamCover(appId),
            confidence: 100,
            reasons: ['Официальный манифест Steam'],
            detectedBy: 'steam-manifest',
          });
        } catch {}
      }
  }
  return games;
}

async function scanUnregisteredSteamFolders(registeredGames, onProgress = () => {}) {
  const candidates = [];
  const registeredFolders = new Set(registeredGames.map((game) => game.installDir.toLowerCase()));
  for (const libraryRoot of await findSteamLibraryRoots()) {
    const common = path.join(libraryRoot, 'steamapps', 'common');
    let entries = [];
    try {
      entries = await fs.readdir(common, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || isSteamUtility(entry.name)) continue;
      const installDir = path.join(common, entry.name);
      if (registeredFolders.has(installDir.toLowerCase())) continue;
      const executable = await findLikelyExe(installDir, 4);
      if (!executable) continue;

      const folderName = cleanTitle(entry.name).toLowerCase().replace(/\s+/g, '');
      const executableName = cleanTitle(path.basename(executable.path)).toLowerCase().replace(/\s+/g, '');
      const similarName = folderName.includes(executableName) || executableName.includes(folderName);
      if (executable.score < 55 && !similarName) continue;

      onProgress(`Steam-папка без манифеста · ${entry.name}`);
      candidates.push({
        id: `steam-folder-${stableId(installDir)}`,
        title: cleanTitle(entry.name),
        source: 'Steam',
        executablePath: executable.path,
        launchTarget: executable.path,
        installDir,
        confidence: Math.min(92, executable.score + (similarName ? 18 : 10)),
        reasons: ['Найдена игровая папка Steam без активного манифеста', ...executable.reasons],
        detectedBy: 'steam-folder',
      });
    }
  }
  return candidates;
}

async function getFixedDrives() {
  try {
    const { stdout } = await execFileAsync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      "Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | Select-Object -ExpandProperty DeviceID",
    ], { windowsHide: true });
    return stdout.split(/\r?\n/).map((line) => line.trim()).filter((line) => /^[A-Z]:$/i.test(line));
  } catch {
    return ['C:'];
  }
}

async function readGameShortcutTargets() {
  const script = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$roots = @(
  [Environment]::GetFolderPath('Desktop'),
  [Environment]::GetFolderPath('CommonDesktopDirectory'),
  [Environment]::GetFolderPath('StartMenu'),
  [Environment]::GetFolderPath('CommonStartMenu')
) | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -Unique
$shell = New-Object -ComObject WScript.Shell
$items = foreach ($root in $roots) {
  Get-ChildItem -LiteralPath $root -Filter '*.lnk' -File -Recurse -ErrorAction SilentlyContinue | ForEach-Object {
    try {
      $link = $shell.CreateShortcut($_.FullName)
      if ($link.TargetPath -and [IO.Path]::GetExtension($link.TargetPath) -ieq '.exe') {
        [PSCustomObject]@{
          Name = $_.BaseName
          ShortcutPath = $_.FullName
          TargetPath = $link.TargetPath
          Arguments = $link.Arguments
          WorkingDirectory = $link.WorkingDirectory
        }
      }
    } catch {}
  }
}
@($items) | ConvertTo-Json -Compress
`;
  try {
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    const { stdout } = await execFileAsync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded,
    ], { windowsHide: true, maxBuffer: 12 * 1024 * 1024 });
    const parsed = JSON.parse(stdout.trim() || '[]');
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return [];
  }
}

async function scanShortcuts(onProgress = () => {}) {
  const candidates = [];
  for (const shortcut of await readGameShortcutTargets()) {
    const target = path.normalize(shortcut.TargetPath || '');
    if (!target || !(await exists(target))) continue;
    const normalizedTarget = target.toLowerCase();
    const protectedApplicationRoot = /\\(?:windows|program files(?: \(x86\))?|users\\[^\\]+\\appdata)\\/i.test(normalizedTarget);
    const knownGameLocation = /\\(?:games?|steamapps\\common|steamlibrary|gog galaxy\\games|ubisoft game launcher\\games|ea games|epic games)\\/i.test(normalizedTarget);
    if (protectedApplicationRoot && !knownGameLocation) continue;
    const workingDirectory = shortcut.WorkingDirectory && await exists(shortcut.WorkingDirectory)
      ? path.normalize(shortcut.WorkingDirectory)
      : path.dirname(target);
    const bestExecutable = await findLikelyExe(workingDirectory, 3);
    if (!bestExecutable || bestExecutable.score < 42) continue;

    const shortcutTitle = cleanShortcutTitle(shortcut.Name || path.basename(target));
    const folderTitle = cleanTitle(path.basename(workingDirectory));
    const normalizedShortcut = shortcutTitle.toLowerCase();
    const normalizedFolder = folderTitle.toLowerCase();
    const hasGameStructure = bestExecutable.reasons.some((reason) =>
      reason === 'Обнаружены библиотеки игрового движка' || reason === 'Обнаружена структура игровых ресурсов');
    if (!hasGameStructure || KNOWN_LAUNCHER_TITLE.test(shortcutTitle)) continue;
    const similarName = normalizedShortcut.includes(normalizedFolder) || normalizedFolder.includes(normalizedShortcut);
    const confidence = Math.min(96, bestExecutable.score + 20 + (similarName ? 14 : 0));
    if (confidence < 64) continue;

    onProgress(`Проверяем ярлык · ${shortcutTitle}`);
    candidates.push({
      id: `shortcut-${stableId(shortcut.ShortcutPath || target)}`,
      title: shortcutTitle,
      source: 'Локальная',
      executablePath: target,
      launchTarget: target,
      installDir: workingDirectory,
      confidence,
      reasons: ['Обнаружен игровой ярлык', ...bestExecutable.reasons],
      detectedBy: 'windows-shortcut',
    });
  }
  return candidates;
}

async function scanTopLevelFolders(onProgress = () => {}) {
  const candidates = [];
  for (const drive of await getFixedDrives()) {
    let entries = [];
    try {
      entries = await fs.readdir(`${drive}\\`, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || TOP_LEVEL_EXCLUDED.test(entry.name)) continue;
      const folder = path.join(`${drive}\\`, entry.name);
      const executable = await findLikelyExe(folder, 3);
      if (!executable || executable.score < 55) continue;
      onProgress(`Проверяем папку · ${folder}`);
      candidates.push({
        id: `root-${stableId(folder)}`,
        title: cleanTitle(entry.name),
        source: 'Локальная',
        executablePath: executable.path,
        launchTarget: executable.path,
        installDir: folder,
        confidence: Math.min(94, executable.score + 12),
        reasons: ['Игра находится в отдельной папке диска', ...executable.reasons],
        detectedBy: 'top-level-probe',
      });
    }
  }
  return candidates;
}

async function getDefaultScanRoots(customRoots = []) {
  const roots = new Set(customRoots.filter(Boolean).map(path.normalize));
  const drives = await getFixedDrives();
  for (const drive of drives) {
    for (const name of KNOWN_ROOT_NAMES) roots.add(`${drive}\\${name}`);
  }
  const homes = [os.homedir(), process.env.PUBLIC].filter(Boolean);
  for (const home of homes) {
    roots.add(path.join(home, 'Desktop'));
    roots.add(path.join(home, 'Games'));
  }
  roots.add(path.join(os.homedir(), 'Documents', 'My Games'));
  roots.add(path.join(os.homedir(), 'OneDrive', 'Documents', 'My Games'));
  roots.add(path.join(os.homedir(), 'Downloads'));
  const programRoots = [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean);
  for (const programRoot of programRoots) {
    for (const folder of ['Ubisoft', 'Ubisoft Game Launcher', 'GOG Galaxy\\Games', 'Epic Games', 'EA Games']) {
      roots.add(path.join(programRoot, folder));
    }
  }
  const checked = [];
  for (const root of roots) if (await exists(root)) checked.push(root);
  return checked;
}

async function scanFolders(customRoots = [], onProgress = () => {}) {
  const candidates = [];
  const roots = await getDefaultScanRoots(customRoots);
  for (const root of roots) {
    onProgress(`Проверяем ${root}`);
    const executables = [];
    async function walk(current, depth) {
      if (depth > 6 || executables.length > 2500) return;
      let entries;
      try {
        entries = await fs.readdir(current, { withFileTypes: true });
      } catch {
        return;
      }
      const siblingNames = entries.map((entry) => entry.name);
      for (const entry of entries) {
        const fullPath = path.join(current, entry.name);
        if (entry.isFile() && /\.exe$/i.test(entry.name)) {
          const assessment = scoreExecutable(fullPath, siblingNames);
          if (assessment.score >= 55) executables.push({ path: fullPath, ...assessment });
        } else if (entry.isDirectory() && !/(?:node_modules|windows|system32|syswow64|cache|temp|logs?|redist|redistributables|support|directx|dotnet|__installer)/i.test(entry.name)) {
          await walk(fullPath, depth + 1);
        }
      }
    }
    await walk(root, 0);

    const byFolder = new Map();
    for (const exe of executables) {
      const key = path.dirname(exe.path).toLowerCase();
      const previous = byFolder.get(key);
      if (!previous || exe.score > previous.score) byFolder.set(key, exe);
    }
    for (const executable of byFolder.values()) {
      const parent = path.basename(path.dirname(executable.path));
      const title = cleanTitle(parent.length > 2 ? parent : path.basename(executable.path));
      if (KNOWN_LAUNCHER_TITLE.test(title)) continue;
      candidates.push({
        id: `local-${stableId(executable.path)}`,
        title,
        source: /ubisoft/i.test(executable.path) ? 'Ubisoft' : 'Локальная',
        executablePath: executable.path,
        launchTarget: executable.path,
        installDir: path.dirname(executable.path),
        confidence: executable.score,
        reasons: executable.reasons,
        detectedBy: 'folder-scan',
      });
    }
  }
  return candidates;
}

async function scanComputer(customRoots, onProgress) {
  const steam = await scanSteam(onProgress);
  const [folderGames, shortcutGames, topLevelGames, unregisteredSteamGames] = await Promise.all([
    scanFolders(customRoots, onProgress),
    scanShortcuts(onProgress),
    scanTopLevelFolders(onProgress),
    scanUnregisteredSteamFolders(steam, onProgress),
  ]);
  const localMap = new Map();
  for (const game of [...folderGames, ...topLevelGames, ...shortcutGames, ...unregisteredSteamGames]) {
    const key = (game.installDir || game.executablePath).toLowerCase();
    const existing = localMap.get(key);
    if (!existing || game.confidence > existing.confidence) localMap.set(key, game);
  }
  const local = [...localMap.values()];
  const seen = new Set(steam.flatMap((game) => [game.executablePath, game.installDir].filter(Boolean).map((item) => item.toLowerCase())));
  const steamFolders = steam.map((game) => game.installDir?.toLowerCase()).filter(Boolean);
  const uniqueLocal = local.filter((game) => {
    if ([game.executablePath, game.installDir].some((item) => seen.has(item.toLowerCase()))) return false;
    const localFolder = (game.installDir || path.dirname(game.executablePath)).toLowerCase();
    return !steamFolders.some((steamFolder) => localFolder === steamFolder || localFolder.startsWith(`${steamFolder}${path.sep}`));
  });
  return {
    games: steam,
    candidates: uniqueLocal,
    roots: await getDefaultScanRoots(customRoots),
  };
}

module.exports = {
  cleanTitle,
  cleanShortcutTitle,
  parseSteamLibraries,
  parseVdfValue,
  isSteamUtility,
  scoreExecutable,
  findLikelyExe,
  scanFolders,
  scanComputer,
  findSteamCover,
  stableId,
};
