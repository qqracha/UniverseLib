const { app } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');

async function waitForScan(window, timeoutMs = 45000) {
  const startedAt = Date.now();
  let observedWorking = false;
  while (Date.now() - startedAt < timeoutMs) {
    const status = await window.webContents.executeJavaScript(`({
      disabled: document.querySelector('#scan-button')?.disabled,
      count: Number(document.querySelector('#all-count')?.textContent || 0),
      review: Number(document.querySelector('#review-count')?.textContent || 0),
      label: document.querySelector('#scan-label')?.textContent
    })`);
    if (status.disabled || status.label !== 'Готово к поиску') observedWorking = true;
    if (observedWorking && !status.disabled && status.label === 'Готово к поиску') return status;
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
  throw new Error('Сканирование не завершилось за отведённое время');
}

(async () => {
  process.env.UNIVERSELIB_TEST = '1';
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'universelib-integration-'));
  app.setPath('userData', dataDir);

  app.on('browser-window-created', (_event, window) => {
    window.webContents.once('did-finish-load', async () => {
      try {
        await new Promise((resolve) => setTimeout(resolve, 400));
        await window.webContents.executeJavaScript("document.querySelector('#scan-button').click()");
        const result = await waitForScan(window);
        await new Promise((resolve) => setTimeout(resolve, 800));
        await window.webContents.executeJavaScript("document.querySelector('.nav-item[data-view=all]').click()");
        await new Promise((resolve) => setTimeout(resolve, 300));
        const rendered = await window.webContents.executeJavaScript(`({
          cards: document.querySelectorAll('.game-card').length,
          heading: document.querySelector('h1')?.textContent,
          subtitle: document.querySelector('.page-head p:last-child')?.textContent,
          scanLabel: document.querySelector('#scan-label')?.textContent
        })`);
        const image = await window.webContents.capturePage();
        const qaDir = path.join(__dirname, '..', 'qa');
        await fs.mkdir(qaDir, { recursive: true });
        await fs.writeFile(path.join(qaDir, 'universelib-after-scan.png'), image.toPNG());
        console.log(JSON.stringify({ result, rendered, dataDir }));
        window.close();
      } catch (error) {
        console.error(error);
        app.exit(1);
      }
    });
  });

  require('../src/main');
})();
