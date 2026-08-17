const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { cleanShortcutTitle, cleanTitle, isSteamUtility, parseSteamLibraries, parseVdfValue, scoreExecutable, stableId } = require('../src/scanner');

test('reads fields from a Steam app manifest', () => {
  const manifest = `"AppState"\n{\n  "appid" "570"\n  "name" "Dota 2"\n  "installdir" "dota 2 beta"\n}`;
  assert.equal(parseVdfValue(manifest, 'appid'), '570');
  assert.equal(parseVdfValue(manifest, 'name'), 'Dota 2');
  assert.equal(parseVdfValue(manifest, 'installdir'), 'dota 2 beta');
});

test('finds every Steam library path', () => {
  const vdf = `"libraryfolders" { "0" { "path" "C:\\\\Program Files (x86)\\\\Steam" } "1" { "path" "D:\\\\Games\\\\Steam" } }`;
  assert.deepEqual(parseSteamLibraries(vdf), [
    'C:\\Program Files (x86)\\Steam',
    'D:\\Games\\Steam',
  ]);
});

test('normalizes executable names for display', () => {
  assert.equal(cleanTitle('My_Game-Win64-Shipping.exe'), 'My Game');
  assert.equal(cleanTitle('Granny.v1.3'), 'Granny');
});

test('rejects installers and recognizes game engine signals', () => {
  assert.equal(scoreExecutable(path.join('D:', 'Games', 'Demo', 'setup.exe'), []).score, 0);
  const game = scoreExecutable(path.join('D:', 'Games', 'Starlight', 'Starlight.exe'), ['UnityPlayer.dll', 'Starlight_Data']);
  assert.ok(game.score >= 80);
  assert.ok(game.reasons.length >= 2);
  const witcher = scoreExecutable(path.join('C:', 'The Witcher 2', 'bin', 'WITCHER2.EXE'), ['fmodex.dll', 'Galaxy.dll']);
  assert.ok(witcher.score >= 55);
  const chromiumApp = scoreExecutable(path.join('C:', 'Apps', 'Example', 'Example.exe'), ['dxil.dll']);
  assert.ok(chromiumApp.score < 55);
});

test('stable ids are deterministic and path-insensitive to case', () => {
  assert.equal(stableId('D:\\Games\\Demo.exe'), stableId('d:\\games\\demo.exe'));
});

test('filters Steam tools that are not games', () => {
  assert.equal(isSteamUtility('Steamworks Common Redistributables'), true);
  assert.equal(isSteamUtility('OBS Studio'), true);
  assert.equal(isSteamUtility('HITMAN World of Assassination'), false);
});

test('cleans common repack markers from shortcut titles', () => {
  assert.equal(cleanShortcutTitle('The Witcher 2 (ReBuild)'), 'The Witcher 2');
  assert.equal(cleanShortcutTitle('Some_Game.exe'), 'Some Game');
});
