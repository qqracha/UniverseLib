const view = document.querySelector('#content-view');
const searchInput = document.querySelector('#search-input');
const detailBackdrop = document.querySelector('#detail-backdrop');
const detailPanel = document.querySelector('#detail-panel');

let library = { games: [], candidates: [], scanRoots: [], lastScanAt: null };
let activeView = 'all';
let gridMode = localStorage.getItem('universelib-layout') || 'grid';
let scanning = false;
let manualDraft = { executablePath: '', title: '', iconDataUrl: '' };

const savedTheme = localStorage.getItem('universelib-theme') || 'dark';
document.documentElement.dataset.theme = savedTheme;

const pageNames = {
  all: ['КОЛЛЕКЦИЯ', 'Все игры', 'Единая библиотека со всего компьютера'],
  recent: ['ПРОДОЛЖИТЬ ПУТЕШЕСТВИЕ', 'Недавние', 'Игры, которые вы запускали последними'],
  favorites: ['КОЛЛЕКЦИЯ', 'Избранное', 'Самые важные игры всегда рядом'],
  steam: ['ИСТОЧНИК · STEAM', 'Steam', 'Игры, импортированные из библиотек Steam'],
  ubisoft: ['ИСТОЧНИК · UBISOFT', 'Ubisoft', 'Игры Ubisoft и Ubisoft Connect'],
  local: ['ИСТОЧНИК · ЛОКАЛЬНЫЕ', 'Локальные игры', 'Портативные и добавленные вручную игры'],
};

function escapeHtml(value = '') {
  return String(value).replace(/[&<>'"]/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;',
  })[character]);
}

function hueFor(value) {
  let hash = 0;
  for (const character of value) hash = (hash * 31 + character.charCodeAt(0)) | 0;
  return Math.abs(hash) % 360;
}

function gradientFor(game) {
  const hue = hueFor(game.id || game.title);
  return `linear-gradient(145deg, hsl(${hue} 25% 35%), hsl(${(hue + 38) % 360} 22% 16%))`;
}

function formatDate(value, fallback = 'Никогда') {
  if (!value) return fallback;
  return new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(value));
}

function sourceLabel(game) {
  if (game.source === 'Добавлена вручную') return 'Своя игра';
  return game.source || 'Локальная';
}

function compactPath(value = '') {
  const parts = value.split(/[\\/]/).filter(Boolean);
  if (parts.length <= 3) return value;
  return `…\\${parts.slice(-3).join('\\')}`;
}

function toast(message, error = false) {
  const element = document.createElement('div');
  element.className = `toast${error ? ' error' : ''}`;
  element.textContent = message;
  document.querySelector('#toast-stack').append(element);
  setTimeout(() => element.remove(), 3800);
}

async function refresh() {
  library = await window.universe.getLibrary();
  document.querySelector('#all-count').textContent = library.games.length;
  document.querySelector('#review-count').textContent = library.candidates.length;
  document.querySelector('#last-scan').textContent = library.lastScanAt
    ? `Последний поиск: ${formatDate(library.lastScanAt)}`
    : 'Сканирование ещё не запускалось';
  render();
}

function gamesForView() {
  let games = [...library.games];
  if (activeView === 'recent') games = games.filter((game) => game.lastPlayed).sort((a, b) => new Date(b.lastPlayed) - new Date(a.lastPlayed));
  if (activeView === 'favorites') games = games.filter((game) => game.favorite);
  if (activeView === 'steam') games = games.filter((game) => game.source === 'Steam');
  if (activeView === 'ubisoft') games = games.filter((game) => game.source === 'Ubisoft');
  if (activeView === 'local') games = games.filter((game) => !['Steam', 'Ubisoft'].includes(game.source));
  const query = searchInput.value.trim().toLowerCase();
  if (query) games = games.filter((game) => `${game.title} ${game.source}`.toLowerCase().includes(query));
  return games;
}

function gameIcon(game, className = 'game-icon') {
  if (game.iconDataUrl) return `<img class="${className}" src="${escapeHtml(game.iconDataUrl)}" alt="">`;
  return `<span class="${className} game-monogram">${escapeHtml(game.title.slice(0, 1).toUpperCase())}</span>`;
}

function gameCover(game, className = 'game-cover') {
  const artwork = game.coverDataUrl
    ? `<img class="cover-image" src="${escapeHtml(game.coverDataUrl)}" alt="Обложка ${escapeHtml(game.title)}">`
    : `<div class="cover-fallback">${gameIcon(game, 'cover-icon')}<strong>${escapeHtml(game.title)}</strong></div>`;
  return `<div class="${className}" style="--game-gradient:${gradientFor(game)}">${artwork}</div>`;
}

function gameCard(game, index) {
  return `
    <article class="game-card" data-game-id="${game.id}" style="animation-delay:${Math.min(index * 35, 300)}ms">
      <div class="game-poster">
        ${gameCover(game)}
        <div class="poster-actions">
          <button class="card-favorite ${game.favorite ? 'on' : ''}" data-action="favorite" title="В избранное" aria-label="В избранное">${game.favorite ? '♥' : '♡'}</button>
          <button class="card-play" data-action="launch"><span>▶</span> Играть</button>
        </div>
      </div>
      <div class="game-meta">
        <h3 class="game-title">${escapeHtml(game.title)}</h3>
        <span class="source-pill">${escapeHtml(sourceLabel(game))}</span>
        <p class="game-path" title="${escapeHtml(game.executablePath || game.launchTarget)}">${escapeHtml(compactPath(game.executablePath || game.launchTarget))}</p>
        <div class="card-facts">${game.confidence && game.confidence < 100 ? `<span>${game.confidence}% уверенности</span>` : ''}<span>${game.launches ? `${game.launches} запуск.` : 'Не запускалась'}</span></div>
      </div>
    </article>`;
}

function recentShelf(games) {
  if (!games.length) return '';
  const recent = [...games]
    .sort((a, b) => {
      const played = new Date(b.lastPlayed || 0) - new Date(a.lastPlayed || 0);
      if (played) return played;
      return (b.launches || 0) - (a.launches || 0) || new Date(b.addedAt || 0) - new Date(a.addedAt || 0);
    })
    .slice(0, 5);
  return `
    <section class="recent-section">
      <div class="section-line"><div><h2>Недавние игры</h2><span>${recent.some((game) => game.lastPlayed) ? 'Продолжить с последнего запуска' : 'Недавно добавленные'}</span></div><i></i></div>
      <div class="recent-strip">
        ${recent.map((game, index) => `
          <article class="recent-card ${index === 0 ? 'featured' : ''}" data-game-id="${game.id}">
            ${gameCover(game, 'recent-cover')}
            <div class="recent-shade"></div>
            <div class="recent-copy"><small>${escapeHtml(sourceLabel(game))}</small><strong>${escapeHtml(game.title)}</strong>${index === 0 ? `<span>${game.lastPlayed ? `Последний запуск · ${formatDate(game.lastPlayed)}` : 'Готова к запуску'}</span>` : ''}</div>
            <button class="recent-play" data-action="launch" aria-label="Играть в ${escapeHtml(game.title)}">▶</button>
          </article>`).join('')}
      </div>
    </section>`;
}

function emptyLibrary() {
  const messages = {
    favorites: ['Здесь пока ничего нет', 'Отмечайте любимые игры сердцем — они появятся здесь.'],
    recent: ['Пока ничего не запускалось', 'Запустите любую игру из UniverseLib, и она появится в этом разделе.'],
  };
  const [title, copy] = messages[activeView] || ['Библиотека пока пустая', 'Запустите быстрый поиск — UniverseLib проверит Steam и основные игровые папки. Или добавьте любую игру вручную.'];
  return `<div class="empty-state"><div class="empty-inner">
    <div class="empty-orbit">▦</div><h2>${title}</h2><p>${copy}</p>
    <div class="action-row"><button class="primary" data-action="scan">Сканировать компьютер</button><button class="secondary" data-action="manual-view">Добавить вручную</button></div>
  </div></div>`;
}

function renderLibrary() {
  const [eyebrow, title, subtitle] = pageNames[activeView] || pageNames.all;
  const games = gamesForView();
  const showRecent = activeView === 'all' && gridMode === 'grid' && !searchInput.value.trim() && games.length;
  return `
    ${showRecent ? recentShelf(games) : ''}
    <div class="page-head ${showRecent ? 'library-section-head' : ''}">
      <div><p class="eyebrow">${eyebrow}</p><h1>${title}</h1><p>${subtitle} · ${games.length}</p></div>
      <div class="segmented"><button class="${gridMode === 'grid' ? 'active' : ''}" data-layout="grid">Плитка</button><button class="${gridMode === 'list' ? 'active' : ''}" data-layout="list">Список</button></div>
    </div>
    ${games.length ? `<div class="library-grid ${gridMode === 'list' ? 'list-view' : ''}">${games.map(gameCard).join('')}</div>` : emptyLibrary()}`;
}

function renderManual() {
  const previewIcon = manualDraft.iconDataUrl
    ? `<img src="${escapeHtml(manualDraft.iconDataUrl)}" alt="">`
    : '＋';
  return `
    <div class="page-head"><div><p class="eyebrow">РУЧНОЕ ДОБАВЛЕНИЕ</p><h1>Игра не нашлась?</h1><p>Укажите главный .exe — остальное UniverseLib заполнит сам</p></div></div>
    <div class="manual-layout">
      <form class="form-card" id="manual-form">
        <div class="drop-zone" id="choose-exe"><div class="drop-icon">＋</div><strong>Выбрать исполняемый файл игры</strong><small>Поддерживаются приложения Windows в формате .exe</small></div>
        <div class="field"><label for="manual-path">ПУТЬ К ИГРЕ</label><div class="input-row"><input id="manual-path" value="${escapeHtml(manualDraft.executablePath)}" placeholder="D:\\Games\\My Game\\game.exe"><button class="secondary" type="button" id="browse-exe">Обзор</button></div></div>
        <div class="field"><label for="manual-title">НАЗВАНИЕ</label><input id="manual-title" value="${escapeHtml(manualDraft.title)}" placeholder="Название заполнится автоматически"></div>
        <div class="game-preview"><div class="preview-icon">${previewIcon}</div><div><strong>${escapeHtml(manualDraft.title || 'Предпросмотр игры')}</strong><small>${escapeHtml(manualDraft.executablePath || 'Сначала выберите .exe')}</small></div></div>
        <button class="primary form-submit" type="submit" ${manualDraft.executablePath ? '' : 'disabled'}>Добавить в библиотеку</button>
      </form>
      <aside class="info-card"><h3>Как это работает</h3><div class="steps">
        <div class="step"><span>1</span><p><strong>Выберите главный файл</strong>Обычно он называется как сама игра. Не выбирайте setup.exe или unins000.exe.</p></div>
        <div class="step"><span>2</span><p><strong>Проверьте название</strong>UniverseLib извлечёт значок и предложит название по папке.</p></div>
        <div class="step"><span>3</span><p><strong>Запускайте отсюда</strong>Игра останется локальной и не будет изменена или перемещена.</p></div>
      </div></aside>
    </div>`;
}

function candidateIcon(candidate) {
  return candidate.iconDataUrl ? `<img src="${escapeHtml(candidate.iconDataUrl)}" alt="">` : '◈';
}

function renderReview() {
  return `
    <div class="page-head"><div><p class="eyebrow">ТРЕБУЕТСЯ ВАШ ВЗГЛЯД</p><h1>Возможно, это игры</h1><p>Подтвердите находки — алгоритм намеренно не добавляет сомнительные файлы сам</p></div></div>
    ${library.candidates.length ? `<div class="candidate-list">${library.candidates.map((candidate) => `
      <article class="candidate-card" data-candidate-id="${candidate.id}">
        <div class="candidate-icon">${candidateIcon(candidate)}</div>
        <div class="candidate-copy"><h3>${escapeHtml(candidate.title)}</h3><p>${escapeHtml(candidate.executablePath)}</p><div class="confidence"><div class="confidence-track"><i style="width:${candidate.confidence}%"></i></div>${candidate.confidence}% · ${escapeHtml(candidate.reasons?.[0] || 'Найдена по структуре папки')}</div></div>
        <div class="candidate-actions"><button class="ignore" data-action="ignore-candidate">Не игра</button><button class="accept" data-action="accept-candidate">Добавить</button></div>
      </article>`).join('')}</div>` : `<div class="empty-state"><div class="empty-inner"><div class="empty-orbit">◎</div><h2>Всё разобрано</h2><p>Сомнительных находок нет. Можно запустить новое сканирование или добавить папку поиска.</p><div class="action-row"><button class="primary" data-action="scan">Сканировать</button></div></div></div>`}`;
}

function renderSettings() {
  return `
    <div class="page-head"><div><p class="eyebrow">ОБЛАСТИ ПОИСКА</p><h1>Папки поиска</h1><p>Добавьте нестандартное место — оно будет проверяться при каждом сканировании</p></div><button class="primary" id="add-root" style="padding:10px 15px">＋ Добавить папку</button></div>
    <div class="root-list">${library.scanRoots.length ? library.scanRoots.map((root) => `<div class="root-card"><span>⌗</span><div><strong>${escapeHtml(root.split(/[\\/]/).filter(Boolean).pop() || root)}</strong><small>${escapeHtml(root)}</small></div></div>`).join('') : `<div class="empty-state"><div class="empty-inner"><div class="empty-orbit">⌗</div><h2>Только стандартные места</h2><p>UniverseLib автоматически проверяет библиотеки лаунчеров и типичные папки Games. Здесь можно добавить нестандартный каталог.</p></div></div>`}</div>`;
}

function render() {
  document.querySelectorAll('.nav-item').forEach((item) => item.classList.toggle('active', item.dataset.view === activeView));
  if (activeView === 'manual') view.innerHTML = renderManual();
  else if (activeView === 'review') view.innerHTML = renderReview();
  else if (activeView === 'settings') view.innerHTML = renderSettings();
  else view.innerHTML = renderLibrary();
}

function selectView(name) {
  activeView = name;
  detailBackdrop.classList.add('hidden');
  render();
}

async function inspectManualPath(executablePath) {
  if (!executablePath) return;
  try {
    manualDraft = await window.universe.inspectGame(executablePath);
    render();
  } catch (error) {
    toast(error.message, true);
  }
}

async function chooseExe() {
  const executablePath = await window.universe.chooseExe();
  if (executablePath) await inspectManualPath(executablePath);
}

async function runScan() {
  if (scanning) return;
  scanning = true;
  const button = document.querySelector('#scan-button');
  button.disabled = true;
  document.querySelector('#scan-indicator').classList.add('working');
  document.querySelector('#scan-label').textContent = 'Начинаем поиск…';
  try {
    library = await window.universe.scan();
    toast(`Поиск завершён: ${library.games.length} игр, ${library.candidates.length} требуют проверки`);
    activeView = library.candidates.length ? 'review' : 'all';
  } catch (error) {
    toast(`Не удалось завершить поиск: ${error.message}`, true);
  } finally {
    scanning = false;
    button.disabled = false;
    document.querySelector('#scan-indicator').classList.remove('working');
    document.querySelector('#scan-label').textContent = 'Готово к поиску';
    await refresh();
  }
}

function showDetail(game) {
  detailPanel.innerHTML = `
    <div class="detail-hero" style="--game-gradient:${gradientFor(game)}">
      <button class="detail-close" data-action="close-detail">×</button>
      <div class="detail-title">${game.iconDataUrl ? `<img src="${escapeHtml(game.iconDataUrl)}" alt="">` : ''}<div><h2>${escapeHtml(game.title)}</h2><p>${escapeHtml(sourceLabel(game))} · ${escapeHtml(game.detectedBy || 'library')}</p></div></div>
    </div>
    <div class="detail-body">
      <button class="primary launch-wide" data-action="detail-launch" data-id="${game.id}">▶ &nbsp; Играть</button>
      <div class="detail-stats"><div class="stat"><small>Запуски</small><strong>${game.launches || 0}</strong></div><div class="stat"><small>Последний</small><strong>${formatDate(game.lastPlayed)}</strong></div><div class="stat"><small>Источник</small><strong>${escapeHtml(sourceLabel(game))}</strong></div></div>
      <div class="path-box">${escapeHtml(game.executablePath || game.launchTarget)}</div>
      <div class="detail-actions"><button class="secondary" data-action="open-folder" data-id="${game.id}">Открыть папку</button><button class="secondary" data-action="detail-favorite" data-id="${game.id}">${game.favorite ? 'Убрать ♥' : 'В избранное ♡'}</button><button class="secondary danger" data-action="remove" data-id="${game.id}">Удалить</button></div>
    </div>`;
  detailBackdrop.classList.remove('hidden');
}

document.querySelector('.sidebar').addEventListener('click', (event) => {
  const target = event.target.closest('[data-view]');
  if (target) selectView(target.dataset.view);
});
document.querySelector('.brand').addEventListener('click', () => selectView('all'));
document.querySelector('#quick-add').addEventListener('click', () => selectView('manual'));
document.querySelector('#theme-toggle').addEventListener('click', () => {
  const theme = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  document.documentElement.dataset.theme = theme;
  localStorage.setItem('universelib-theme', theme);
});
document.querySelector('#scan-button').addEventListener('click', runScan);
searchInput.addEventListener('input', () => {
  if (!pageNames[activeView]) activeView = 'all';
  render();
});

view.addEventListener('click', async (event) => {
  const layoutButton = event.target.closest('[data-layout]');
  if (layoutButton) {
    gridMode = layoutButton.dataset.layout;
    localStorage.setItem('universelib-layout', gridMode);
    render();
    return;
  }
  const action = event.target.closest('[data-action]')?.dataset.action;
  if (action === 'scan') return runScan();
  if (action === 'manual-view') return selectView('manual');
  if (event.target.closest('#choose-exe') || event.target.closest('#browse-exe')) return chooseExe();
  if (event.target.closest('#add-root')) {
    const root = await window.universe.chooseFolder();
    if (root) { await window.universe.addRoot(root); await refresh(); toast('Папка добавлена в область поиска'); }
    return;
  }

  const candidate = event.target.closest('[data-candidate-id]');
  if (candidate && action === 'accept-candidate') {
    await window.universe.acceptCandidate(candidate.dataset.candidateId); await refresh(); toast('Игра добавлена в библиотеку'); return;
  }
  if (candidate && action === 'ignore-candidate') {
    await window.universe.ignoreCandidate(candidate.dataset.candidateId); await refresh(); return;
  }

  const card = event.target.closest('[data-game-id]');
  if (!card) return;
  const game = library.games.find((item) => item.id === card.dataset.gameId);
  if (!game) return;
  if (action === 'favorite') {
    await window.universe.updateGame(game.id, { favorite: !game.favorite }); await refresh(); return;
  }
  if (action === 'launch') {
    event.stopPropagation();
    try { await window.universe.launch(game.id); toast(`Запускаем ${game.title}`); await refresh(); } catch (error) { toast(error.message, true); }
    return;
  }
  showDetail(game);
});

view.addEventListener('change', (event) => {
  if (event.target.id === 'manual-path') inspectManualPath(event.target.value.trim());
});
view.addEventListener('input', (event) => {
  if (event.target.id === 'manual-title') manualDraft.title = event.target.value;
  if (event.target.id === 'manual-path') manualDraft.executablePath = event.target.value;
});
view.addEventListener('submit', async (event) => {
  if (event.target.id !== 'manual-form') return;
  event.preventDefault();
  try {
    await window.universe.addManual(manualDraft);
    const title = manualDraft.title;
    manualDraft = { executablePath: '', title: '', iconDataUrl: '' };
    await refresh();
    selectView('all');
    toast(`${title || 'Игра'} добавлена в UniverseLib`);
  } catch (error) {
    toast(error.message, true);
  }
});

detailBackdrop.addEventListener('click', async (event) => {
  if (event.target === detailBackdrop || event.target.closest('[data-action="close-detail"]')) {
    detailBackdrop.classList.add('hidden'); return;
  }
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const game = library.games.find((item) => item.id === button.dataset.id);
  if (!game) return;
  try {
    if (button.dataset.action === 'detail-launch') { await window.universe.launch(game.id); toast(`Запускаем ${game.title}`); }
    if (button.dataset.action === 'open-folder') await window.universe.openFolder(game.id);
    if (button.dataset.action === 'detail-favorite') { await window.universe.updateGame(game.id, { favorite: !game.favorite }); toast(game.favorite ? 'Убрано из избранного' : 'Добавлено в избранное'); }
    if (button.dataset.action === 'remove') {
      if (confirm(`Убрать «${game.title}» из UniverseLib? Файлы игры останутся на месте.`)) {
        await window.universe.removeGame(game.id); detailBackdrop.classList.add('hidden'); toast('Игра убрана из библиотеки');
      }
    }
    await refresh();
  } catch (error) { toast(error.message, true); }
});

window.universe.onScanProgress((message) => {
  if (scanning) document.querySelector('#scan-label').textContent = message;
});

document.addEventListener('keydown', (event) => {
  if (event.ctrlKey && event.key.toLowerCase() === 'k') { event.preventDefault(); searchInput.focus(); }
  if (event.key === 'Escape') detailBackdrop.classList.add('hidden');
});

refresh().catch((error) => toast(error.message, true));
