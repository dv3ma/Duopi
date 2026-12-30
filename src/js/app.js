/* Экраны приложения: главная, поиск, избранное, настройки + плеер */

import { t, setLang, getLang, LANGS } from './i18n.js';
import {
  SOURCE_META,
  esc,
  fmtTime,
  greetingKey,
  cardHTML,
  listItemHTML,
  artHTML,
  flagHTML,
  skeletonRow,
  emptyHTML,
  segmented,
  toast,
  sourceIcon,
  favKey,
} from './ui.js';
import * as player from './player.js';
import * as offline from './offline.js';
import { spawnSnow, wireFrost } from './winter.js';
import { setSettings } from './store.js';
import { startBot, botStatus, disconnectBot, onLogin, notifyLogin } from './bot.js';

export const app = {
  settings: null,
  info: null,
  view: 'home',
  feed: null,
  searchQuery: '',
  searchResults: null,
  searchErrors: {},
  searchTab: 'all',
  searching: false,
  searchBack: 'home', // откуда открыли поиск — туда возвращает кнопка «назад»
  favorites: [],
  history: [],
  tg: { connected: false, code: null, username: '', botName: '' },
};

const registry = new Map();
const viewHost = () => document.getElementById('view');
const register = (list) => (Array.isArray(list) ? list.forEach((x) => x && registry.set(x.uid, x)) : null);
export const getTrack = (uid) => registry.get(uid);

/* ═══════════════════ тема / язык / источники ═══════════════════ */

export function applyTheme(theme, accent) {
  const root = document.documentElement;
  const effective = theme === 'system' ? app.info?.systemTheme || 'dark' : theme;
  root.dataset.theme = effective || 'dark';
  // чёрный акцент убран из палитры — старые сохранения показываем серым
  if (accent === 'black') accent = 'gray';
  // фиолетовые акценты убраны из палитры — старые сохранения показываем синим
  if (accent === 'violet' || accent === 'indigo' || accent === 'fuchsia') accent = 'blue';
  if (accent) root.dataset.accent = accent;
}

export function applyLang(lang) {
  setLang(lang);
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    el.textContent = t(el.dataset.i18n);
  });
}

async function saveSettings(patch) {
  app.settings = await window.duopi.settings.set(patch);
  setSettings(app.settings);
  return app.settings;
}

/* ═══════════════════ навигация ═══════════════════ */

/** Файл, открытый через ассоциацию в системе (см. main.js openMediaFile) */
function playOpenedFile(rec) {
  if (!rec?.url) return;
  const title = String(rec.name || '').replace(/\.[^.]+$/, '');
  if (!title) return;
  player.playTrack({
    uid: 'file:' + rec.url,
    title,
    artist: '',
    art: '',
    source: 'local',
    localUrl: rec.url,
  });
}

/** 0.3.0-beta.3 → «0.3.0 BETA 3» — как пользователь просит писать версию */
function prettyVersion(v) {
  const s = String(v || '0.3.0');
  const m = /^(\d+\.\d+\.\d+)-beta\.?(\d+)?/i.exec(s);
  return m ? `${m[1]} BETA ${m[2] || ''}`.trim() : s;
}

/** Вкладки навигации. На телефоне поиска в панели нет — поиск
    открывается иконкой в шапке, зато история живёт отдельной
    вкладкой внизу, как и просил пользователь. */
function navItems() {
  const items = [{ id: 'home', icon: 'home', key: 'nav_home' }];
  if (window.duopi.__bridge) items.push({ id: 'history', icon: 'history', key: 'history_side' });
  else items.push({ id: 'search', icon: 'search', key: 'nav_search' });
  items.push({ id: 'favorites', icon: 'favorite', key: 'nav_favorites' });
  // музыка с устройства — отдельная вкладка и на телефоне (5 вкладок внизу);
  // в узкой нижней панели под короткий лейбл
  items.push({ id: 'local', icon: 'library_music', key: window.duopi.__bridge ? 'nav_local' : 'local_title' });
  items.push({ id: 'settings', icon: 'settings', key: 'nav_settings' });
  return items;
}

function renderNav() {
  const host = document.getElementById('nav');
  host.innerHTML = navItems()
    .map(
      (n) => `
    <button class="nav-item ${app.view === n.id ? 'active' : ''}" data-nav="${n.id}" type="button">
      <span class="material-symbols-outlined">${n.icon}</span>
      <span>${esc(t(n.key))}</span>
    </button>`
    )
    .join('');
  host.querySelectorAll('[data-nav]').forEach((b) =>
    b.addEventListener('click', () => navigate(b.dataset.nav))
  );
}

export function navigate(view) {
  const changed = app.view !== view;
  app.view = view;
  renderNav();
  renderView();
  renderSidebar(); // подсветка активного плейлиста в панели
  document.getElementById('viewport').scrollTop = 0;
  // запоминаем, где пользователь был — откроем этим же экраном при следующем запуске
  if (changed && ['home', 'search', 'favorites', 'settings', 'history', 'local'].includes(view)) {
    window.duopi.settings.set({ lastView: view }).then((st) => {
      app.settings = st;
      setSettings(st);
    }).catch(() => {});
  }
}

function renderView() {
  const host = viewHost();
  host.classList.remove('view-enter');
  void host.offsetWidth;
  host.classList.add('view-enter');

  switch (app.view) {
    case 'search':
      renderSearch();
      break;
    case 'history':
      renderHistory();
      break;
    case 'favorites':
      renderFavorites();
      break;
    case 'local':
      renderLocal();
      break;
    case 'settings':
      renderSettings();
      break;
    case 'artist':
      renderArtist();
      break;
    case 'album':
      renderAlbum();
      break;
    case 'import':
      renderImport();
      break;
    default:
      renderHome();
  }
}

/* ═════════ СТРАНИЦЫ АРТИСТА И АЛЬБОМА ═════════
   По клику на имя исполнителя — его карточка (фото + популярное),
   по клику на название трека — альбом с треками. Поиск не трогаем. */

function metaSourceView() {
  return ['home', 'search', 'favorites', 'settings', 'history', 'local'].includes(app.view)
    ? app.view
    : app.backView || 'home';
}

export function openArtistPage(name) {
  if (!name) return;
  app.backView = metaSourceView();
  app.artistName = String(name);
  navigate('artist');
}

export function openAlbumPage(track) {
  if (!track) return;
  app.backView = metaSourceView();
  app.albumTrack = track;
  navigate('album');
}

function backHeadHTML(title, sub) {
  return `
    <div class="page-head reveal">
      <div class="page-back">
        <button class="icon-btn" id="page-back" type="button" title="${esc(t('back'))}">
          <span class="material-symbols-outlined">arrow_back</span>
        </button>
        <div>
          <h1 class="page-title">${esc(title)}</h1>
          <div class="page-sub">${esc(sub)}</div>
        </div>
      </div>
    </div>`;
}

function wireBack(host) {
  host.querySelector('#page-back')?.addEventListener('click', () => navigate(app.backView || 'home'));
}

async function renderArtist() {
  const host = viewHost();
  const name = app.artistName || '';
  host.innerHTML = backHeadHTML(name, t('loading')) + skeletonRow(6);
  wireBack(host);

  let info = null;
  try {
    info = await window.duopi.artist(name);
  } catch (e) {
    console.warn('[artist]', e);
  }
  if (app.view !== 'artist' || app.artistName !== name) return;

  if (!info || !info.tracks || !info.tracks.length) {
    host.innerHTML =
      backHeadHTML(name, '') + emptyHTML('person_off', t('nothing_here'), t('nothing_here_sub'));
    wireBack(host);
    return;
  }

  host.innerHTML = `
    ${backHeadHTML(info.name, `${info.tracks.length} · ${t('artist_top')}`)}
    <div class="artist-hero reveal">
      ${
        info.picture
          ? `<img class="artist-pic" src="${esc(info.picture)}" alt="" onerror="this.remove()">`
          : `<div class="artist-pic artist-pic-fallback"><span class="material-symbols-outlined">person</span></div>`
      }
      <div class="artist-actions">
        <button class="icon-btn icon-btn-lg" id="artist-play" type="button" title="${esc(t('play_all'))}" aria-label="${esc(t('play_all'))}">
          <span class="material-symbols-outlined">play_arrow</span>
        </button>
      </div>
    </div>
    <div class="list stagger">${info.tracks.map((x) => listItemHTML(x)).join('')}</div>`;
  wireBack(host);
  register(info.tracks);
  bindList(host, info.tracks);
  host.querySelector('#artist-play')?.addEventListener('click', () => {
    player.playTrack(info.tracks[0], info.tracks);
    updatePlayingMarks();
  });
}

async function renderAlbum() {
  const host = viewHost();
  const track = app.albumTrack;
  const fallbackTitle = [track?.artist, track?.album].filter(Boolean).join(' — ') || track?.title || '';
  host.innerHTML = backHeadHTML(fallbackTitle, t('loading')) + skeletonRow(6);
  wireBack(host);

  let info = null;
  try {
    info = await window.duopi.album(track);
  } catch (e) {
    console.warn('[album]', e);
  }
  if (app.view !== 'album' || app.albumTrack !== track) return;

  if (!info || !info.tracks || !info.tracks.length) {
    host.innerHTML =
      backHeadHTML(fallbackTitle, '') + emptyHTML('album', t('nothing_here'), t('nothing_here_sub'));
    wireBack(host);
    return;
  }

  host.innerHTML = `
    ${backHeadHTML(info.title, [info.artist, info.date].filter(Boolean).join(' · '))}
    <div class="artist-hero reveal">
      ${
        info.cover
          ? `<img class="artist-pic album-pic" src="${esc(info.cover)}" alt="" onerror="this.remove()">`
          : `<div class="artist-pic album-pic artist-pic-fallback"><span class="material-symbols-outlined">album</span></div>`
      }
      <div class="artist-actions">
        <button class="icon-btn icon-btn-lg" id="album-play" type="button" title="${esc(t('play_all'))}" aria-label="${esc(t('play_all'))}">
          <span class="material-symbols-outlined">play_arrow</span>
        </button>
      </div>
    </div>
    <div class="list stagger">${info.tracks.map((x, i) => listItemHTML(x, { rank: i + 1 })).join('')}</div>`;
  wireBack(host);
  register(info.tracks);
  bindList(host, info.tracks);
  host.querySelector('#album-play')?.addEventListener('click', () => {
    player.playTrack(info.tracks[0], info.tracks);
    updatePlayingMarks();
  });
}

/* ═══════════════════ ГЛАВНАЯ ═══════════════════ */

async function renderHome(force = false) {
  const host = viewHost();
  host.innerHTML = `
    <div class="page-head reveal">
      <div>
        <h1 class="greeting">${esc(t(greetingKey()))}, <span>${esc(profileName())}</span></h1>
        <div class="page-sub">${esc(t('home_sub'))}</div>
      </div>
      <div class="head-actions">
        <button class="icon-btn" id="home-refresh" type="button" title="${esc(t('refresh'))}" aria-label="${esc(t('refresh'))}">
          <span class="material-symbols-outlined">refresh</span><span class="btn-label">${esc(t('refresh'))}</span>
        </button>
      </div>
    </div>
    <section class="mix-hero reveal" id="mix-hero">
      <canvas class="mix-canvas" id="mix-canvas" aria-hidden="true"></canvas>
      <div class="hero-content">
        <div class="hero-now" id="hero-now" hidden>
          <div class="hero-art" id="hero-art"></div>
          <div class="hero-meta">
            <b id="hero-title"></b>
            <span id="hero-artist"></span>
          </div>
        </div>
        <div class="mix-text">
          <b>${esc(t('mix_title'))}</b>
          <div>${esc(t('mix_sub'))}</div>
        </div>
        <button class="mix-play" id="mix-play" type="button" title="${esc(t('mix_play'))}" aria-label="${esc(t('mix_play'))}">
          <span class="material-symbols-outlined">play_arrow</span>
        </button>
      </div>
    </section>
    <div id="home-body">${window.duopi.__bridge ? '' : skeletonRow(6)}</div>`;

  host.querySelector('#home-refresh').addEventListener('click', () => renderHome(true));
  host.querySelector('#mix-play')?.addEventListener('click', onMix);
  // волна микса анимируется и на телефоне — как на десктопе
  startMixCanvas(host.querySelector('#mix-canvas'));
  updateMixHero();

  // мгновенный старт: рисуем сохранённую ленту, потом тихо обновляем
  const cached = force ? null : readFeedCache();

  // режим гостя («пропустить вход через ТГ-бота»): лента сервисов
  // недоступна — на главной только локальные файлы
  if (app.settings?.guest) {
    const body = host.querySelector('#home-body');
    const [saved, local] = await Promise.all([
      offline.listTracks().catch(() => []),
      window.duopi.local.list().catch(() => []),
    ]);
    const seen = new Set();
    const items = [...saved, ...local].filter((x) => {
      if (!x?.uid || seen.has(x.uid)) return false;
      seen.add(x.uid);
      return true;
    });
    if (items.length) {
      const localFeed = [{ id: 'local', title: t('downloaded'), icon: 'download', items }];
      app.feed = localFeed;
      paintHomeBody(body, localFeed);
    } else {
      app.feed = [];
      body.innerHTML = emptyHTML('folder_off', t('guest_empty'), t('guest_empty_sub'));
    }
    return;
  }

  if (cached) {
    app.feed = cached;
    paintHomeBody(host.querySelector('#home-body'), cached);
  }

  let feed;
  try {
    feed = await window.duopi.feed(force);
    app.feed = feed;
  } catch (e) {
    if (cached) return; // есть сохранённая лента — оставляем её
    const body = host.querySelector('#home-body');
    // офлайн: показываем скачанные треки — они играют без интернета
    const saved = await offline.listTracks().catch(() => []);
    if (saved.length) {
      paintHomeBody(body, [{ id: 'offline', title: t('downloaded'), icon: 'download', items: saved }]);
      return;
    }
    body.innerHTML = emptyHTML(
      'cloud_off',
      t('nothing_here'),
      t('nothing_here_sub'),
      `<button class="icon-btn" id="home-retry" title="${esc(t('refresh'))}" aria-label="${esc(t('refresh'))}"><span class="material-symbols-outlined">refresh</span></button>`
    );
    host.querySelector('#home-retry')?.addEventListener('click', () => renderHome(true));
    return;
  }

  if (app.view !== 'home') return;

  paintHomeBody(host.querySelector('#home-body'), feed);
  writeFeedCache(feed);
}

/** Полная история прослушиваний — отдельная вкладка внизу (телефон). */
function renderHistory() {
  const host = viewHost();
  const hist = app.history || [];
  register(hist);

  host.innerHTML = `
    <div class="page-head reveal">
      <div>
        <h1 class="page-title">${esc(t('history_side'))}</h1>
        <div class="page-sub">${esc(t('home_sub'))}</div>
      </div>
    </div>
    ${
      hist.length
        ? `<div class="list stagger">${hist.map((x) => listItemHTML(x, { download: true })).join('')}</div>`
        : emptyHTML('history', t('history_side'), t('nothing_here_sub'))
    }`;

  bindList(host, hist);
  markDownloaded(host);
  healArt(app.history).catch(() => {}); // вернуть обложки, потерянные при синхронизации
}

/* ═══════════ МУЗЫКА С УСТРОЙСТВА (папка «Музыка») ═══════════
   На ПК — пункт боковой панели, на телефоне — вход с главной.
   Файлы играются напрямую с диска/памяти, интернет не нужен. */

async function renderLocal() {
  const host = viewHost();
  host.innerHTML = `
    <div class="page-head reveal">
      <div>
        <h1 class="page-title">${esc(t('local_title'))}</h1>
        <div class="page-sub">${esc(t('local_sub'))}</div>
      </div>
      <div class="head-actions">
        <button class="icon-btn" id="local-refresh" type="button" title="${esc(t('refresh'))}" aria-label="${esc(t('refresh'))}">
          <span class="material-symbols-outlined">refresh</span><span class="btn-label">${esc(t('refresh'))}</span>
        </button>
      </div>
    </div>
    <div id="local-body">${skeletonRow(6)}</div>`;

  host.querySelector('#local-refresh').addEventListener('click', () => renderLocal());
  paintLocalBody(host.querySelector('#local-body'));
}

async function paintLocalBody(body) {
  if (!body) return;
  let res;
  try {
    res = await window.duopi.local.list();
  } catch (e) {
    if (app.view !== 'local') return;
    body.innerHTML = emptyHTML('folder_off', t('local_error'), String(e.message || e));
    return;
  }
  if (app.view !== 'local') return;

  if (!res || res.granted === false) {
    body.innerHTML = emptyHTML(
      'lock',
      t('local_permission'),
      t('local_permission_sub'),
      `<button class="icon-btn" id="local-grant" title="${esc(t('local_grant'))}" aria-label="${esc(t('local_grant'))}"><span class="material-symbols-outlined">lock_open</span></button>`
    );
    body.querySelector('#local-grant')?.addEventListener('click', async () => {
      await window.duopi.local.permission().catch(() => {});
      paintLocalBody(body);
    });
    return;
  }

  const tracks = res.tracks || [];
  if (res.error === 'empty' || !tracks.length) {
    body.innerHTML = emptyHTML('library_music', t('local_empty'), t('local_empty_sub'));
    return;
  }

  body.innerHTML = `
    <div class="local-bar">
      <span class="page-sub">${tracks.length} · ${esc(t('local_hint'))}</span>
      <button class="icon-btn" id="local-playall" type="button" title="${esc(t('play_all'))}" aria-label="${esc(t('play_all'))}">
        <span class="material-symbols-outlined">play_arrow</span><span class="btn-label">${esc(t('play_all'))}</span>
      </button>
    </div>
    <div class="list stagger">${tracks.map((x) => listItemHTML(x)).join('')}</div>`;

  body.querySelector('#local-playall')?.addEventListener('click', () => {
    player.playTrack(tracks[0], tracks);
    updatePlayingMarks();
  });
  bindList(body, tracks);
}

/** Сохранённая между запусками главная — чтобы не было скелетона */
const FEED_CACHE_KEY = 'duopi-feed-cache-v2';
function readFeedCache() {
  try {
    const v = JSON.parse(localStorage.getItem(FEED_CACHE_KEY));
    return Array.isArray(v) && v.length ? v : null;
  } catch {
    return null;
  }
}
function writeFeedCache(feed) {
  try {
    if (feed && feed.length) localStorage.setItem(FEED_CACHE_KEY, JSON.stringify(feed));
  } catch {
    /* переполнение — не страшно */
  }
}

function paintHomeBody(body, feed) {
  if (!body) return;

  // на телефоне под миксом ничего не показываем — только микс (ТЗ)
  if (window.duopi.__bridge) {
    body.innerHTML = '';
    return;
  }

  if (!feed || !feed.length) {
    body.innerHTML = emptyHTML('music_off', t('nothing_here'), t('nothing_here_sub'));
    return;
  }

  register(feed.flatMap((s) => s.items));

  // без «героя»: под миксом сразу секции (трек-заглушка убрана)
  body.innerHTML = `
    <div class="stagger">
      ${feed.map((s) => sectionHTML(s)).join('')}
    </div>`;

  body.querySelectorAll('.section').forEach((sec) => {
    const id = sec.dataset.section;
    const section = feed.find((s) => s.id === id);

    // кнопки листания карусели вместо ползунка
    const row = sec.querySelector('.row');
    const step = () => Math.max(260, (row?.clientWidth || 600) * 0.8);
    sec.querySelector('[data-row-prev]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      row?.scrollBy({ left: -step(), behavior: 'smooth' });
    });
    sec.querySelector('[data-row-next]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      row?.scrollBy({ left: step(), behavior: 'smooth' });
    });

    sec.querySelectorAll('.card').forEach((card) => {
      card.addEventListener('click', (e) => {
        const track = getTrack(card.dataset.uid);
        if (!track) return;
        // на телефоне по названию/исполнителю включается трек,
        // на ПК — открывается страница альбома/исполнителя (как раньше)
        const mobile = !!window.duopi.__bridge;
        const opener = e.target.closest('[data-open-album], [data-open-artist]');
        if (e.target.closest('button') && !(mobile && opener)) return;
        player.playTrack(track, section.items);
        updatePlayingMarks();
      });
      card.querySelector('[data-open-artist]')?.addEventListener('click', (e) => {
        if (window.duopi.__bridge) return;
        e.stopPropagation();
        const track = getTrack(card.dataset.uid);
        if (track) openArtistPage(track.artist);
      });
      card.querySelector('[data-open-album]')?.addEventListener('click', (e) => {
        if (window.duopi.__bridge) return;
        e.stopPropagation();
        const track = getTrack(card.dataset.uid);
        if (track) openAlbumPage(track);
      });
      const playBtn = card.querySelector('[data-play]');
      playBtn?.addEventListener('click', (e) => {
        e.stopPropagation();
        const track = getTrack(card.dataset.uid);
        if (!track) return;
        // этот же трек — пауза/продолжение, как на панели плеера
        if (player.current()?.uid === track.uid) player.toggle();
        else player.playTrack(track, section.items);
        updatePlayingMarks();
      });
    });
  });
  // карточки главной перерисованы — метка текущего трека должна вернуться
  updatePlayingMarks();
}

/* ═══════════════════ МИКС: подборка под вкус ═══════════════════ */

/* ——— Герой главной: сетка точек + светящаяся линия (как в генерации ChatGPT) ——— */
function parseCssColor(str, fb) {
  const s = String(str || '').trim();
  let m = s.match(/^#([0-9a-f]{6})$/i);
  if (m) {
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  m = s.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/);
  if (m) return [Math.round(+m[1]), Math.round(+m[2]), Math.round(+m[3])];
  return fb;
}

function startMixCanvas(canvas) {
  if (!canvas || canvas.dataset.on) return;
  canvas.dataset.on = '1';
  const ctx = canvas.getContext('2d');
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  // анимация идёт везде (включая телефон), но держим 30 FPS — как на десктопе
  const staticMode = false;
  const size = () => {
    canvas.width = Math.max(1, Math.round(canvas.clientWidth * dpr));
    canvas.height = Math.max(1, Math.round(canvas.clientHeight * dpr));
  };
  size();
  const ro = new ResizeObserver(() => {
    size();
    if (staticMode) draw(Math.random() * 100); // перерисовать под новый размер
  });
  ro.observe(canvas);

  const GAP = 16 * dpr;
  let t = Math.random() * 100;
  let raf = 0;
  let last = 0;
  // цвета темы читаем один раз на кадр-смену, а не каждый кадр:
  // getComputedStyle по документу — это пересчёт стилей на каждом rAF
  let palette = null;
  let paletteKey = '';

  function readPalette() {
    const styles = getComputedStyle(document.documentElement);
    const key = styles.getPropertyValue('--accent') + '|' + styles.getPropertyValue('--accent-2');
    if (key === paletteKey && palette) return palette;
    paletteKey = key;
    const [ar, ag, ab] = parseCssColor(styles.getPropertyValue('--accent'), [168, 85, 247]);
    const [br, bg2, bb] = parseCssColor(styles.getPropertyValue('--accent-2'), [236, 72, 153]);
    palette = { ar, ag, ab, br, bg2, bb };
    return palette;
  }

  function draw(now) {
    if (!canvas.isConnected) {
      ro.disconnect();
      cancelAnimationFrame(raf);
      canvas.dataset.on = '';
      return;
    }
    const w = canvas.width;
    const h = canvas.height;
    const { ar, ag, ab, br, bg2, bb } = readPalette();

    ctx.clearRect(0, 0, w, h);
    t = now;
    const amp = h * 0.16;
    const mid = h / 2;
    const wave = (x) => mid + Math.sin(x / (130 * dpr) - t * 2.1) * amp + Math.sin(x / (47 * dpr) + t * 1.3) * amp * 0.35;

    // светящаяся линия вдоль волны
    ctx.save();
    ctx.lineCap = 'round';
    // плоский стиль: одна цветовая заливка вместо градиентной растяжки
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 2.2 * dpr;
    ctx.shadowColor = `rgba(${ar},${ag},${ab},0.9)`;
    ctx.shadowBlur = 16 * dpr;
    ctx.beginPath();
    for (let x = 0; x <= w; x += 6 * dpr) {
      const y = wave(x);
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.restore();

    // сетка точек: рядом с волной — ярче и крупнее (glow),
    // каждая точка слегка пульсирует — поле выглядит «живым»
    ctx.fillStyle = '#000';
    for (let y = GAP / 2; y < h; y += GAP) {
      for (let x = GAP / 2; x < w; x += GAP) {
        const d = Math.abs(y - wave(x));
        const glow = Math.max(0, 1 - d / (72 * dpr));
        const ease = glow * glow;
        const tw = 0.72 + 0.28 * Math.sin(t * 1.7 + x * 0.021 + y * 0.017);
        const a = (0.07 + ease * 0.88) * tw;
        const r = (0.9 + ease * 2.6 + 0.4 * Math.sin(x * 0.05 + y * 0.043)) * dpr;
        // плоский стиль: точки одного цвета акцента, без переходов
        ctx.fillStyle = `rgba(${ar},${ag},${ab},${a})`;
        ctx.beginPath();
        ctx.arc(x, y, Math.max(0.5, r), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  if (staticMode) {
    // один кадр — без цикла и без теней на каждой точке
    draw(t);
    return;
  }

  function frame(ts) {
    if (!canvas.isConnected) {
      ro.disconnect();
      canvas.dataset.on = '';
      return;
    }
    // десктоп: 30 FPS достаточно для волны и вдвое меньше работы
    if (ts - last >= 33) {
      last = ts;
      t += 0.016; // как 0.008 за кадр при 60 FPS
      draw(t);
    }
    raf = requestAnimationFrame(frame);
  }
  raf = requestAnimationFrame(frame);
}

/** Обложка и название трека в герое (при воспроизведении) */
function updateMixHero() {
  const hero = document.getElementById('mix-hero');
  if (!hero) return;
  const now = hero.querySelector('#hero-now');
  if (!now) return;
  const track = player.current();
  if (!track) {
    now.hidden = true;
    hero.classList.remove('has-now');
    return;
  }
  now.hidden = false;
  hero.classList.add('has-now');
  const art = hero.querySelector('#hero-art');
  if (art.dataset.uid !== track.uid) {
    art.dataset.uid = track.uid;
    art.innerHTML = track.art
      ? `<img src="${esc(track.art)}" alt="" onerror="this.remove()">`
      : `<span class="material-symbols-outlined">music_note</span>`;
  }
  const title = hero.querySelector('#hero-title');
  const artist = hero.querySelector('#hero-artist');
  if (title.textContent !== track.title) title.textContent = track.title;
  if (artist.textContent !== track.artist) artist.textContent = track.artist;
}
// один раз на всё время работы приложения — обновляем героя при смене трека
player.on('change', updateMixHero);

function shuffle(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Рейтинг артистов по избранному, лайкам и истории прослушиваний */
function tasteArtists(favs, likes, hist) {
  const score = new Map();
  const name = new Map();
  const bump = (t, w) => {
    if (!t || !t.artist) return;
    const k = String(t.artist).trim().toLowerCase();
    score.set(k, (score.get(k) || 0) + w);
    if (!name.get(k)) name.set(k, String(t.artist).trim());
  };
  (favs || []).forEach((t) => bump(t, 5));
  (likes || []).forEach((t) => bump(t, 4));
  (hist || []).slice(0, 40).forEach((t, i) => bump(t, i < 8 ? 3 : 1));
  return [...score.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([k]) => name.get(k))
    .filter(Boolean);
}

/** Микс = любимые артисты (вкус) + популярное (чарты/рекомендации) */
async function buildMix() {
  const [favs, likes, hist] = await Promise.all([
    window.duopi.favorites.list().catch(() => []),
    window.duopi.tg.likesGet().catch(() => []),
    window.duopi.history.list().catch(() => []),
  ]);

  const feed = app.feed?.length
    ? app.feed
    : app.settings?.guest
      ? [] // гость: сетевую ленту не запрашиваем
      : await window.duopi.feed(true).catch(() => []);
  app.feed = feed;

  const recent = new Set((hist || []).slice(0, 6).map((t) => t.uid));
  const seen = new Set();
  const out = [];
  const add = (list) => {
    for (const t of list || []) {
      if (t && t.uid && !seen.has(t.uid) && !recent.has(t.uid)) {
        seen.add(t.uid);
        out.push(t);
      }
    }
  };

  // 1. вкус — треки любимых артистов
  // window.duopi.search возвращает {results, errors} — раскладываем в один список
  const flat = (res) => Object.values((res && res.results) || {}).flat().filter((t) => t && t.uid);
  const taste = tasteArtists(favs, likes, hist);
  for (const artist of taste) {
    if (out.length >= 12) break;
    try {
      add(flat(await window.duopi.search(artist)).slice(0, 8));
    } catch {}
  }

  // 1б. похожие по стилю: артисты-соседи любимых (Deezer related) —
  //     обязательно ДРУГИЕ исполнители, а не только те же самые.
  //     Семена — любимые артисты, при неудаче — артисты из чартов ленты.
  const tasteSet = new Set(taste.map((a) => String(a).toLowerCase()));
  const feedArtists = [
    ...new Set(feed.flatMap((s) => s.items).map((t) => t && t.artist).filter(Boolean)),
  ];
  const simTracks = [];
  const simSeen = new Set();
  for (const seed of [...taste, ...feedArtists]) {
    if (simTracks.length >= 12) break;
    try {
      const sim = (await window.duopi.artistSimilar(seed)) || [];
      for (const t of sim.slice(0, 6)) {
        if (!t || !t.uid || seen.has(t.uid) || recent.has(t.uid) || simSeen.has(t.uid)) continue;
        // только чужие артисты: своё уже дал шаг «вкус»
        if (tasteSet.has(String(t.artist || '').toLowerCase())) continue;
        simSeen.add(t.uid);
        simTracks.push(t);
      }
    } catch {}
  }
  add(shuffle(simTracks));

  // 2. популярное — чарты и рекомендации, чтобы микс был «в курсе»
  const pop = (id) => (feed.find((s) => s.id === id) || { items: [] }).items;
  add(shuffle(pop('charts')));
  add(shuffle(pop('sp')));
  add(shuffle(pop('sc')));
  if (out.length < 24) add(shuffle(pop('yt')));
  if (out.length < 20) add(shuffle(pop('new')));

  // 3. лёгкий шаффл: вкус впереди, дальше — вперемеш
  const head = out.slice(0, 6);
  const tail = shuffle(out.slice(6));
  return head.concat(tail).slice(0, 30);
}

let mixBusy = false;
async function onMix() {
  if (mixBusy) return;
  mixBusy = true;
  const btn = document.getElementById('mix-play');
  const label = btn?.querySelector('.mix-label');
  const icon = btn?.querySelector('.material-symbols-outlined');
  const prev = label?.textContent || t('mix_play');
  btn?.classList.add('loading');
  if (label) label.textContent = t('mix_build');
  if (icon) icon.textContent = 'progress_activity';
  try {
    const mix = await buildMix();
    if (!mix.length) {
      toast(t('nothing_here'), 'music_off');
    } else {
      player.playTrack(mix[0], mix);
      updatePlayingMarks();
      toast(t('mix_ready'), 'auto_awesome');
    }
  } catch (e) {
    toast(e?.message || 'Error', 'error');
  } finally {
    mixBusy = false;
    btn?.classList.remove('loading');
    if (label) label.textContent = prev;
    if (icon) icon.textContent = 'play_arrow';
  }
}

function sectionHTML(section) {
  const icon = section.icon || 'queue_music';
  return `
  <section class="section" data-section="${esc(section.id)}">
    <div class="section-head">
      <span class="material-symbols-outlined">${icon}</span>
      <h2 class="section-title">${esc(section.title)}</h2>
      <span class="section-more">${section.items.length}</span>
      <div class="row-nav">
        <button class="icon-btn" data-row-prev type="button" title="${esc(t('back'))}">
          <span class="material-symbols-outlined">chevron_left</span>
        </button>
        <button class="icon-btn" data-row-next type="button" title="${esc(t('forward'))}">
          <span class="material-symbols-outlined">chevron_right</span>
        </button>
      </div>
    </div>
    <div class="row">
      ${section.items.map((x) => cardHTML(x)).join('')}
    </div>
  </section>`;
}

/* ═══════════════════ ПОИСК ═══════════════════ */

const SUGGESTIONS = [
  'Daft Punk',
  'The Weeknd',
  'Молчат Дома',
  'Billie Eilish',
  'Кино',
  'Tame Impala',
  'Dua Lipa',
  'Баста',
];

/** Значение в полях поиска: на телефоне поле живёт во вкладке «Поиск». */
function setSearchInput(value) {
  const top = document.getElementById('q');
  if (top) top.value = value;
  const mob = document.getElementById('qm');
  if (mob) {
    mob.value = value;
    const clear = document.getElementById('qm-clear');
    if (clear) clear.hidden = !value;
  }
}

/** Поле поиска внутри вкладки (на телефоне верхнего searchbox нет). */
function wireMobileSearch() {
  const inp = document.getElementById('qm');
  const clear = document.getElementById('qm-clear');
  if (!inp) return;
  if (app.searchQuery) {
    inp.value = app.searchQuery;
    if (clear) clear.hidden = !app.searchQuery;
  }
  inp.addEventListener('input', () => {
    if (clear) clear.hidden = !inp.value;
  });
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') runSearch(inp.value);
  });
  clear?.addEventListener('click', () => {
    inp.value = '';
    clear.hidden = true;
    inp.focus();
  });
}

function renderSearch() {
  const host = viewHost();
  const enabled = enabledSources();
  // у «Только иконки» вкладки-источники показываются логотипами вместо текста
  const tabs = [
    { v: 'all', label: t('tab_all'), icon: '<span class="material-symbols-outlined">tune</span>' },
    ...enabled.map((s) => ({ v: s, label: SOURCE_META[s].label, icon: sourceIcon(s) })),
  ];

  if (app.searchTab !== 'all' && !enabled.includes(app.searchTab)) app.searchTab = 'all';

  const mobile = !!window.duopi.__bridge;
  host.innerHTML = `
    <div class="page-head reveal">
      ${
        mobile
          ? `<button class="icon-btn page-back" id="search-back" type="button" title="${esc(t('back'))}">
          <span class="material-symbols-outlined">arrow_back</span>
        </button>`
          : ''
      }
      <div>
        <h1 class="page-title">${esc(t('search_title'))}</h1>
        <div class="page-sub">${esc(t('search_empty_sub'))}</div>
      </div>
    </div>
    ${
      mobile
        ? `<div class="msearch reveal">
        <span class="material-symbols-outlined">search</span>
        <input id="qm" type="search" autocomplete="off" spellcheck="false" placeholder="${esc(t('search_placeholder'))}">
        <button class="clear" id="qm-clear" type="button" hidden>
          <span class="material-symbols-outlined">close</span>
        </button>
      </div>`
        : ''
    }
    <div class="seg" id="search-tabs"></div>
    <div id="search-body" style="margin-top:20px"></div>`;

  if (mobile) wireMobileSearch();
  host.querySelector('#search-back')?.addEventListener('click', () => navigate(app.searchBack || 'home'));

  segmented(
    host.querySelector('#search-tabs'),
    tabs,
    app.searchTab,
    (v) => {
      app.searchTab = v;
      renderSearchBody();
    }
  );

  renderSearchBody();
}

/** Карточка профиля исполнителя в выдаче поиска */
function artistChipHTML(a) {
  return `
    <button class="artist-chip" type="button" data-artist="${esc(a.name)}">
      ${
        a.picture
          ? `<img src="${esc(a.picture)}" alt="" loading="lazy" onerror="this.remove()">`
          : `<span class="material-symbols-outlined">person</span>`
      }
      <span class="artist-chip-name">${esc(a.name)}</span>
    </button>`;
}

function renderSearchBody() {
  const body = document.getElementById('search-body');
  if (!body) return;

  if (app.searching) {
    body.innerHTML = skeletonRow(6);
    return;
  }

  if (!app.searchResults) {
    // вместо подсказок — реальная история поиска; пока её нет, стартовые идеи
    const hist = Array.isArray(app.settings?.searchHistory) ? app.settings.searchHistory : [];
    const chips = hist.length ? hist : SUGGESTIONS;
    body.innerHTML =
      emptyHTML('search', t('search_empty'), t('search_empty_sub')) +
      `<div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;align-items:center">
        ${chips.map((s) => `<button class="chip" data-suggest="${esc(s)}">${esc(s)}</button>`).join('')}
        ${
          hist.length
            ? `<button class="chip" data-clear-hist type="button" title="${esc(t('history_clear'))}">
                 <span class="material-symbols-outlined" style="font-size:15px;vertical-align:-2px">close</span>
                 ${esc(t('history_clear'))}
               </button>`
            : ''
        }
      </div>`;
    body.querySelectorAll('[data-suggest]').forEach((b) =>
      b.addEventListener('click', () => {
        setSearchInput(b.dataset.suggest);
        runSearch(b.dataset.suggest);
      })
    );
    body.querySelector('[data-clear-hist]')?.addEventListener('click', async () => {
      app.settings.searchHistory = [];
      await saveSettings({ searchHistory: [] });
      renderSearchBody();
    });
    return;
  }

  const { results, errors, artists = [] } = app.searchResults;
  let items;
  if (app.searchTab === 'all') {
    items = [];
    for (const list of Object.values(results)) items.push(...list);
  } else {
    items = results[app.searchTab] || [];
  }
  register(items);

  if (!items.length && !artists.length) {
    body.innerHTML = emptyHTML('search_off', t('no_results'), t('no_results_sub'));
    return;
  }

  const chips = Object.entries(results)
    .filter(([, v]) => v.length)
    .map(([k]) => `<span class="badge ${k}">${SOURCE_META[k]?.label || k}: ${results[k].length}</span>`)
    .join(' ');

  body.innerHTML = `
    ${
      app.searchTab === 'all' && artists.length
        ? `<div class="section-head" style="margin-top:6px">
      <span class="material-symbols-outlined">person_search</span>
      <h2 class="section-title">${esc(t('artists'))}</h2>
    </div>
    <div class="artist-strip">${artists.map(artistChipHTML).join('')}</div>`
        : ''
    }
    ${
      items.length
        ? `<div style="display:flex;gap:8px;align-items:center;margin:14px 0;flex-wrap:wrap">
      <span class="page-sub">${esc(t('results_in'))}</span>${chips}
    </div>
    <div class="list stagger">${items.map((x) => listItemHTML(x)).join('')}</div>`
        : ''
    }`;
  body.querySelectorAll('[data-artist]').forEach((b) =>
    b.addEventListener('click', () => openArtistPage(b.dataset.artist))
  );
  bindList(body, items);
}

export async function runSearch(query) {
  const q = String(query || '').trim();
  if (!q) return;
  app.searchQuery = q;
  app.searching = true;
  // история поиска: последнее — первым (для пустого состояния поиска)
  try {
    const prev = Array.isArray(app.settings?.searchHistory) ? app.settings.searchHistory : [];
    const hist = [q, ...prev.filter((x) => String(x).toLowerCase() !== q.toLowerCase())].slice(0, 10);
    app.settings.searchHistory = hist;
    saveSettings({ searchHistory: hist }).catch(() => {});
  } catch {
    /* не критично */
  }
  if (app.view !== 'search') navigate('search');
  else renderSearchBody();

  // режим гостя: сетевой поиск не идём — ищем только по локальным файлам
  // (скачанные треки + «Музыка с устройства»)
  if (app.settings?.guest) {
    const [saved, local] = await Promise.all([
      offline.listTracks().catch(() => []),
      window.duopi.local.list().catch(() => []),
    ]);
    const nq = q.toLowerCase();
    const seen = new Set();
    const items = [...saved, ...local].filter((x) => {
      if (!x?.uid || seen.has(x.uid)) return false;
      const hit = `${x.title || ''} ${x.artist || ''}`.toLowerCase().includes(nq);
      if (hit) seen.add(x.uid);
      return hit;
    });
    app.searchResults = { results: { local: items }, errors: {} };
    app.searchErrors = {};
    app.searching = false;
    if (app.view === 'search') renderSearchBody();
    return;
  }

  const enabled = enabledSources();
  const sources = {};
  // явно отмечаем выключенные: обработчик считает источник включённым,
  // если ключ не равен false
  for (const s of Object.keys(SOURCE_META)) sources[s] = enabled.includes(s);

  try {
    const res = await window.duopi.search(q, sources);
    app.searchResults = res;
    app.searchErrors = res.errors || {};
  } catch (e) {
    app.searchResults = { results: {}, errors: { global: e.message } };
  } finally {
    app.searching = false;
    if (app.view === 'search') renderSearchBody();
  }
}

function enabledSources() {
  // режим гостя («пропустить вход через ТГ-бота»): сервисы недоступны,
  // из музыки остаются только локальные файлы
  if (app.settings?.guest) return [];
  const src = app.settings?.sources || {};
  const list = Object.keys(SOURCE_META).filter((k) => src[k] !== false);
  return list.length ? list : Object.keys(SOURCE_META);
}

/* ═══════════════════ ИЗБРАННОЕ ═══════════════════ */

/**
 * Обложки у треков избранного/истории.
 *
 * Избранное синхронизируется через закреплённое сообщение бота, которое
 * экономит место и иногда хранит треки без art. Достаём недостающие
 * обложки поиском и подставляем прямо в список, без перерисовки экрана.
 */
function findArt(track) {
  const q = [track.title, track.artist].filter(Boolean).join(' ').trim();
  if (!q) return Promise.resolve(null);
  const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const title = norm(track.title);
  const artist = norm(track.artist);
  return window.duopi
    .search(q, { youtube: false, soundcloud: true, spotify: true, web: true, ng: false, artists: false })
    .then((res) => {
      const all = [].concat(...Object.values(res?.results || {}));
      const exact = all.find((c) => norm(c.title) === title && (!artist || norm(c.artist) === artist));
      const same = all.find((c) => norm(c.title) === title);
      return (exact || same)?.art || null;
    })
    .catch(() => null);
}

function paintArt(uid, art) {
  if (!art) return;
  document.querySelectorAll('.list-item').forEach((row) => {
    if (row.dataset.uid !== uid) return;
    const box = row.querySelector('.list-art');
    if (!box || box.querySelector('img')) return;
    box.classList.remove('list-art-fallback');
    // вставляем картинку перед кнопкой play — её трогать нельзя
    const img = document.createElement('img');
    img.src = art;
    img.alt = '';
    img.loading = 'lazy';
    img.addEventListener('error', () => img.remove());
    box.insertBefore(img, box.firstChild);
  });
}

/** Найти недостающие обложки у списка и сохранить результат */
async function healArt(list) {
  const todo = (list || []).filter((t) => t && !t.art && t.title);
  if (!todo.length) return 0;
  let fixed = 0;
  for (const t of todo) {
    const art = await findArt(t);
    if (!art) continue;
    t.art = art;
    fixed++;
    paintArt(t.uid, art);
  }
  if (fixed) {
    try {
      await saveSettings(
        list === app.favorites ? { favorites: app.favorites } : { history: app.history }
      );
    } catch (e) {
      console.warn('[art] save:', e.message);
    }
  }
  return fixed;
}

function renderFavorites() {
  const host = viewHost();
  // свежие лайки сверху — независимо от того, откуда трек пришёл
  const favs = [...app.favorites].sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
  register(favs);

  host.innerHTML = `
    <div class="page-head reveal">
      <div>
        <h1 class="page-title">${esc(t('favorites_title'))}</h1>
        <div class="page-sub">${esc(t('favorites_sub'))} · ${favs.length}</div>
      </div>
      <div class="head-actions">
        <button class="icon-btn" id="fav-import" type="button" title="${esc(t('import'))}" aria-label="${esc(t('import'))}">
          <span class="material-symbols-outlined">add_link</span><span class="btn-label">${esc(t('import'))}</span>
        </button>
        ${favs.length ? `<div class="head-actions" id="fav-dl-actions"></div>` : ''}
      </div>
    </div>
    ${
      favs.length
        ? `<div class="list stagger">${favs.map((x) => listItemHTML(x, { download: true })).join('')}</div>`
        : emptyHTML('favorite_border', t('favorites_empty'), t('favorites_empty_sub'))
    }`;

  bindList(host, favs);
  markDownloaded(host); // галочки у уже скачанных треков
  renderDlActions(favs);
  host.querySelector('#fav-import')?.addEventListener('click', () => navigate('import'));
  healArt(app.favorites).catch(() => {}); // вернуть обложки, потерянные при синхронизации
}

/* ─── оффлайн: скачивание треков избранного в локальный кэш ─── */

/**
 * Кнопка скачивания: три состояния.
 *  idle  — стрелка скачивания;
 *  busy  — кольцо прогресса (реальные проценты) + подпрыгивающая стрелка;
 *  done  — галочка с пружинным «попом».
 */
const DL_RING_C = 2 * Math.PI * 15; // длина окружности кольца r=15
function setDlState(btn, state, pct = 0) {
  if (!btn) return;
  btn.classList.toggle('busy', state === 'busy');
  btn.classList.toggle('done', state === 'done');
  if (state !== 'busy') btn.classList.remove('frozen');
  if (state === 'busy') {
    btn.innerHTML = `
      <svg class="dl-ring" viewBox="0 0 36 36" aria-hidden="true">
        <circle class="dl-bg" cx="18" cy="18" r="15"></circle>
        <circle class="dl-fg" cx="18" cy="18" r="15" style="
          stroke-dasharray:${DL_RING_C.toFixed(2)};
          stroke-dashoffset:${(DL_RING_C * (1 - pct)).toFixed(2)}"></circle>
      </svg>
      <span class="material-symbols-outlined dl-arrow">arrow_downward</span>`;
    btn.classList.toggle('indet', pct <= 0); // нет content-length — кольцо крутится само
  } else if (state === 'done') {
    btn.classList.remove('indet');
    btn.innerHTML = `<span class="material-symbols-outlined">check_circle</span>`;
  } else {
    btn.classList.remove('indet');
    btn.innerHTML = `<span class="material-symbols-outlined">download</span>`;
  }
}
const setDownloaded = (btn, on = true) => setDlState(btn, on ? 'done' : 'idle');

/** Отмечает галочкой все уже скачанные треки в списке */
export async function markDownloaded(host) {
  const btns = [...(host || document).querySelectorAll('button[data-download]')];
  if (!btns.length) return;
  const flags = await Promise.all(
    btns.map((b) => offline.hasTrack(b.dataset.download).catch(() => false))
  );
  btns.forEach((b, i) => setDownloaded(b, flags[i]));
}

export async function downloadTrack(track, btn, { silent = false } = {}) {
  if (await offline.hasTrack(track.uid).catch(() => false)) {
    // Клик пользователя по кнопке-галочке — это toggle: трек уже скачан,
    // значит удаляем его из кэша (без тоста «Уже в кэше»).
    // btn==null (автоскачивание) и silent («Скачать всё») — просто пропуск.
    if (btn && !silent) {
      const ok = await offline.removeTrack(track.uid).catch(() => false);
      if (ok) {
        // сразу возвращаем вид «не скачано» — без ожидания перерисовки списка
        setDownloaded(btn, false);
        toast(t('track_removed'), 'delete');
      } else {
        // не удалилось — возвращаем истинное состояние кнопки
        const still = await offline.hasTrack(track.uid).catch(() => false);
        setDownloaded(btn, still);
        toast(t('download_fail'), 'error');
      }
      return false;
    }
    if (!silent && btn) toast(t('already_downloaded'), 'download_done');
    setDownloaded(btn, true);
    return true;
  }
  setDlState(btn, 'busy', 0);
  if (btn) btn.disabled = true;
  try {
    const r = await window.duopi.resolve(track);
    if (!r?.url && r?.engine !== 'widget') throw new Error(t('no_source'));
    // живое кольцо прогресса: обновляем только при реальном изменении
    let last = -1;
    const paint = (pct) => {
      if (!btn) return;
      if (dlCtl.paused) return; // на паузе кольцо замирает (класс frozen)
      const p = Math.round(pct * 100);
      if (p === last) return;
      last = p;
      btn.classList.toggle('indet', p <= 0);
      const fg = btn.querySelector('.dl-fg');
      if (fg) fg.style.strokeDashoffset = String(DL_RING_C * (1 - pct));
    };
    // gate: пауза «Скачать всё» останавливает ТЕКУЩУЮ загрузку мгновенно —
    // чтение потока встаёт, кольцо замирает, продолжение идёт с того же
    // байта. Стоп — бросает исключение и обрывает скачивание.
    const gate = async () => {
      while (dlCtl.paused && !dlCtl.stop) {
        if (btn) btn.classList.add('frozen');
        await sleep(120);
      }
      if (btn) btn.classList.remove('frozen');
      if (dlCtl.stop) throw new Error('stopped');
    };
    await offline.saveTrack(track, r.url, { onProgress: paint, gate });
    setDlState(btn, 'done');
    if (!silent) toast(t('downloaded'), 'download_done');
    return true;
  } catch (e) {
    console.warn('[offline] download failed:', e);
    setDlState(btn, 'idle');
    if (!silent) toast(t('download_fail') + ': ' + (e?.message || ''), 'error');
    else console.warn('[offline]', track.title, e.message);
    return false;
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.classList.remove('frozen');
    }
  }
}

/* ─── «Скачать всё»: пауза/продолжить, галочка «всё скачано», удаление ─── */

const dlCtl = { running: false, paused: false, stop: false };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function downloadedCount(favs) {
  const saved = await offline.listTracks().catch(() => []);
  const set = new Set(saved.map((x) => x.uid));
  return favs.filter((f) => set.has(f.uid)).length;
}

async function renderDlActions(favs) {
  const host = document.getElementById('fav-dl-actions');
  if (!host) return;
  const total = favs.length;
  const cnt = await downloadedCount(favs);
  const all = total > 0 && cnt >= total;

  let html = '';
  if (dlCtl.running) {
    // кнопки шапки — иконки, счётчик отдельным бейджем
    const plbl = esc(dlCtl.paused ? t('dl_resume') : t('dl_pause'));
    html += `<button class="icon-btn" id="dl-pause" type="button" title="${plbl}" aria-label="${plbl}">
      <span class="material-symbols-outlined">${dlCtl.paused ? 'play_arrow' : 'pause'}</span><span class="btn-label">${plbl}</span>
    </button>
    <span class="head-progress">${cnt}/${total}</span>`;
  } else if (all) {
    html += `<button class="icon-btn is-done" id="dl-all" type="button" disabled title="${esc(t('all_downloaded'))}" aria-label="${esc(t('all_downloaded'))}">
      <span class="material-symbols-outlined">check_circle</span>
    </button>`;
  } else {
    const lbl = esc(cnt > 0 ? t('download_more') : t('download_all'));
    html += `<button class="icon-btn" id="dl-all" type="button" title="${lbl}${cnt > 0 ? ` (${total - cnt})` : ''}" aria-label="${lbl}">
      <span class="material-symbols-outlined">download</span><span class="btn-label">${lbl}</span>${cnt > 0 ? `<i class="icon-badge">${total - cnt}</i>` : ''}
    </button>`;
  }
  if (cnt > 0) {
    const clbl = esc(t('delete_downloaded'));
    html += `<button class="icon-btn btn-danger" id="dl-clear" type="button" title="${clbl} (${cnt})" aria-label="${clbl}">
      <span class="material-symbols-outlined">delete</span><span class="btn-label">${clbl}</span>
    </button>`;
  }
  host.innerHTML = html;

  host.querySelector('#dl-all')?.addEventListener('click', () => downloadAll(favs));
  host.querySelector('#dl-pause')?.addEventListener('click', () => {
    dlCtl.paused = !dlCtl.paused;
    renderDlActions(favs);
  });
  host.querySelector('#dl-clear')?.addEventListener('click', async () => {
    const saved = await offline.listTracks().catch(() => []);
    for (const x of saved) await offline.removeTrack(x.uid).catch(() => {});
    toast(t('deleted_downloaded'), 'delete');
    await renderDlActions(favs);
    await markDownloaded(document.getElementById('view'));
  });
}

async function downloadAll(favs) {
  if (dlCtl.running) return;
  dlCtl.running = true;
  dlCtl.paused = false;
  dlCtl.stop = false;
  await renderDlActions(favs);

  let done = 0;
  try {
    for (const track of favs) {
      // пауза: ждём, пока пользователь продолжит или остановит
      while (dlCtl.paused && !dlCtl.stop) await sleep(250);
      if (dlCtl.stop) break;
      if (await offline.hasTrack(track.uid).catch(() => false)) continue;
      const rowBtn = document.querySelector(`button[data-download="${CSS.escape(track.uid)}"]`);
      const ok = await downloadTrack(track, rowBtn, { silent: true });
      if (ok) done++;
      await markDownloaded(document.getElementById('view'));
      await renderDlActions(favs);
    }
  } finally {
    dlCtl.running = false;
    dlCtl.paused = false;
    await renderDlActions(favs);
    await markDownloaded(document.getElementById('view'));
  }

  const cnt = await downloadedCount(favs);
  if (cnt >= favs.length) toast(t('all_downloaded'), 'check_circle');
  else if (done) toast(`${t('downloaded')}: ${done}`, 'download_done');
}

/* ─── история: живёт только в боковой панели ─── */

export function renderSideHistory() {
  const box = document.getElementById('side-history');
  const block = document.getElementById('side-history-block');
  if (!box || !block) return;
  const hist = app.history || [];
  block.hidden = !hist.length || app.settings?.sideHistory === false;
  const html = hist
    .slice(0, 12)
    .map(
      (t) => `
      <div class="side-hist-item" data-uid="${esc(t.uid)}" title="${esc(t.title)} — ${esc(t.artist)}">
        <span class="material-symbols-outlined hist-ic">history</span>
        <span class="side-hist-txt"><b>${esc(t.title)}</b><span>${esc(t.artist)}</span></span>
      </div>`
    )
    .join('');
  // список не изменился — не трогаем DOM, строки не мигают
  if (box.dataset.html === html) return;
  box.dataset.html = html;
  box.innerHTML = html;
  register(hist);
  box.querySelectorAll('.side-hist-item').forEach((row) =>
    row.addEventListener('click', () => {
      const track = getTrack(row.dataset.uid);
      if (track) {
        player.playTrack(track, hist);
        updatePlayingMarks();
      }
    })
  );
}

/* ═══════════════════ ИМПОРТ ТРЕКОВ ═══════════════════
   Ссылка на плейлист/альбом Spotify или Deezer → список треков
   с чекбоксами: выбираешь, что переносить в избранное. */

function renderImport() {
  const host = viewHost();
  host.innerHTML = `
    ${backHeadHTML(t('import'), t('import_sub'))}
    <div class="import-bar reveal">
      <span class="material-symbols-outlined">link</span>
      <input class="import-input" id="imp-url" type="url" inputmode="url"
             placeholder="${esc(t('import_placeholder'))}" spellcheck="false" />
      <button class="icon-btn" id="imp-find" type="button" title="${esc(t('import_find'))}" aria-label="${esc(t('import_find'))}"><span class="material-symbols-outlined">search</span></button>
    </div>
    <div class="import-bar reveal">
      <span class="material-symbols-outlined">upload_file</span>
      <input class="import-input" id="imp-file-name" readonly
             placeholder="${esc(t('import_csv_placeholder'))}" />
      <button class="icon-btn" id="imp-file-btn" type="button" title="${esc(t('import_csv_pick'))}" aria-label="${esc(t('import_csv_pick'))}"><span class="material-symbols-outlined">upload_file</span></button>
      <input type="file" id="imp-file" accept=".csv,.json,text/csv,application/json" hidden />
    </div>
    <div class="import-hint reveal">
      <span class="page-sub">${esc(t('import_csv_hint'))}</span>
      <button class="icon-btn" id="imp-exportify" type="button" title="${esc(t('import_csv_open'))}" aria-label="${esc(t('import_csv_open'))}">
        <span class="material-symbols-outlined">open_in_new</span>
      </button>
    </div>
    <div id="imp-body">${emptyHTML('add_link', t('import_hint'), t('import_hint_sub'))}</div>`;
  wireBack(host);

  const input = host.querySelector('#imp-url');
  const find = host.querySelector('#imp-find');
  const run = async () => {
    const url = input.value.trim();
    if (!url) return;
    find.disabled = true;
    find.innerHTML = `<span class="material-symbols-outlined spin">progress_activity</span>${esc(t('import_find'))}`;
    const body = host.querySelector('#imp-body');
    try {
      const res = await window.duopi.import(url);
      renderImportList(res);
    } catch (e) {
      body.innerHTML = emptyHTML('error', t('import_failed'), e?.message || '');
    } finally {
      find.disabled = false;
      find.innerHTML = esc(t('import_find'));
    }
  };
  find.addEventListener('click', run);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') run();
  });
  input.focus();

  // ——— импорт из файла: CSV (Exportify) или JSON ———
  const fileInput = host.querySelector('#imp-file');
  const nameInput = host.querySelector('#imp-file-name');
  const pickFile = () => fileInput?.click();
  host.querySelector('#imp-file-btn')?.addEventListener('click', pickFile);
  nameInput?.addEventListener('click', pickFile);
  host.querySelector('#imp-exportify')?.addEventListener('click', () =>
    window.duopi.shell.open('https://exportify.app')
  );
  fileInput?.addEventListener('change', async () => {
    const f = fileInput.files && fileInput.files[0];
    if (!f) return;
    if (nameInput) nameInput.value = f.name;
    const body = host.querySelector('#imp-body');
    try {
      const text = await f.text();
      const tracks = parseImportFile(text);
      if (!tracks.length) throw new Error(t('import_csv_empty'));
      renderImportList({ title: f.name, source: t('import_source_file'), tracks, cover: '' });
    } catch (e) {
      body.innerHTML = emptyHTML('error', t('import_csv_bad'), e?.message || '');
    }
    fileInput.value = ''; // чтобы тот же файл можно было выбрать повторно
  });
}

/* ────────── разбор файлов экспорта: CSV и JSON ────────── */

/** CSV по RFC 4180: кавычки, запятые и переводы строк внутри полей */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQ = false;
      } else field += ch;
    } else if (ch === '"') {
      inQ = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  if (field !== '' || row.length) {
    row.push(field);
    if (row.some((c) => c.trim() !== '')) rows.push(row);
  }
  return rows;
}

/** Метки колонок: покрываем Exportify и другие экспортеры (ru/en) */
function csvCol(head, ...names) {
  return head.findIndex((h) => names.includes(h));
}

function csvDuration(v) {
  const n = parseFloat(String(v || '').replace(/[^\d.]/g, ''));
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n > 10000 ? Math.round(n / 1000) : Math.round(n); // мс или сек
}

function spotifyUid(v) {
  const s = String(v || '');
  const m = s.match(/spotify:track:([A-Za-z0-9]+)/) || s.match(/open\.spotify\.com\/(?:intl-[a-z-]+\/)?track\/([A-Za-z0-9]+)/);
  return m ? 'import:spotify:' + m[1] : '';
}

function tracksFromCsv(text) {
  const rows = parseCsv(String(text).replace(/^\uFEFF/, ''));
  if (rows.length < 2) return [];
  const head = rows[0].map((h) => h.trim().toLowerCase());
  let iTitle = csvCol(head, 'track name', 'track title', 'track', 'name', 'title', 'название', 'название трека');
  let iArtist = csvCol(head, 'artist name(s)', 'artist name', 'artists', 'artist', 'исполнитель', 'исполнитель(и)');
  let iAlbum = csvCol(head, 'album name(s)', 'album name', 'albums', 'album', 'альбом');
  let iUri = csvCol(head, 'spotify uri', 'track uri', 'spotify url', 'uri', 'url', 'link', 'ссылка');
  let iDur = csvCol(head, 'duration (ms)', 'duration ms', 'duration_ms', 'duration', 'duration (sec)', 'продолжительность');
  if (iTitle < 0 && !/track|name|title|назван/.test(head[0] || '')) {
    // без узнаваемого заголовка — типичный порядок экспорта: название, артист, альбом, ссылка, длительность
    [iTitle, iArtist, iAlbum, iUri, iDur] = [0, 1, 2, 3, 4];
  }
  if (iTitle < 0) return [];
  return rows
    .slice(1)
    .map((r) => ({
      title: (r[iTitle] || '').trim(),
      artist: iArtist >= 0 ? (r[iArtist] || '').trim() : '',
      album: iAlbum >= 0 ? (r[iAlbum] || '').trim() : '',
      uid: iUri >= 0 ? spotifyUid(r[iUri]) : '',
      duration: iDur >= 0 ? csvDuration(r[iDur]) : 0,
      art: '',
    }))
    .filter((t) => t.title);
}

function tracksFromJson(data) {
  const list = Array.isArray(data)
    ? data
    : Array.isArray(data?.tracks)
      ? data.tracks
      : Array.isArray(data?.items) // веб-формат Spotify API
        ? data.items.map((x) => x?.track || x)
        : Array.isArray(data?.data)
          ? data.data
          : [];
  return list
    .map((x) => {
      if (!x || typeof x !== 'object') return null;
      const artists = Array.isArray(x.artists) ? x.artists.map((a) => a?.name || a || '').filter(Boolean).join(', ') : '';
      return {
        title: String(x.title || x.name || x.trackName || '').trim(),
        artist: String(x.artist || x.artistName || artists || x.author || '').trim(),
        album: String(x.album?.name || x.albumName || x.album || '').trim(),
        uid: spotifyUid(x.uri || x.spotifyUri || x.url || x.link),
        duration: csvDuration(x.duration_ms ?? x.durationMs ?? x.duration),
        art: String(x.art || x.cover || x.image || x.album?.images?.[0]?.url || ''),
      };
    })
    .filter((t) => t && t.title);
}

/** Файл экспорта → треки приложения; повторы внутри файла убираем */
function parseImportFile(text) {
  const raw = String(text || '').trim();
  if (!raw) throw new Error(t('import_csv_empty'));
  let rows = null;
  if (raw[0] === '{' || raw[0] === '[') {
    try {
      rows = tracksFromJson(JSON.parse(raw));
    } catch {
      rows = null;
    }
  }
  if (!rows) rows = tracksFromCsv(raw);
  const seen = new Set();
  const out = [];
  for (const r of rows) {
    const title = String(r.title || '').trim();
    if (!title) continue;
    const artist = String(r.artist || '').trim();
    const uid = r.uid || `import:file:${(title + '|' + artist).toLowerCase().replace(/\s+/g, ' ').trim()}`;
    if (seen.has(uid)) continue;
    seen.add(uid);
    out.push({
      uid,
      id: '',
      source: 'web',
      title,
      artist,
      album: String(r.album || '').trim(),
      duration: Number(r.duration) || 0,
      art: String(r.art || ''),
    });
  }
  return out;
}

function renderImportList(res) {
  const body = document.getElementById('imp-body');
  if (!body) return;
  const tracks = res.tracks || [];
  if (!tracks.length) {
    body.innerHTML = emptyHTML('music_off', t('import_not_found'), t('import_not_found_sub'));
    return;
  }
  // уже добавленное не даём добавить снова: по uid и по паре «название — исполнитель»
  const normKey = (x) =>
    `${String(x.title || '').toLowerCase().replace(/\s+/g, ' ').trim()}|${String(x.artist || '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim()}`;
  const existing = new Set(app.favorites.map((f) => f.uid));
  const existingKeys = new Set(app.favorites.map(normKey));
  const isExisting = (tr) => existing.has(tr.uid) || existingKeys.has(normKey(tr));
  const canAdd = tracks.some((t) => !isExisting(t));

  body.innerHTML = `
    <div class="imp-head reveal">
      ${res.cover ? `<img class="imp-cover" src="${esc(res.cover)}" alt="" onerror="this.remove()">` : `<div class="imp-cover imp-cover-fallback"><span class="material-symbols-outlined">library_music</span></div>`}
      <div>
        <h2 class="imp-title">${esc(res.title)}</h2>
        <div class="page-sub">${esc(res.source)} · ${tracks.length} ${esc(t('import_tracks'))}</div>
      </div>
      <div class="imp-toolbar">
        <button class="icon-btn" id="imp-all" type="button" title="${esc(t('import_select_all'))}" aria-label="${esc(t('import_select_all'))}"><span class="material-symbols-outlined">select_all</span></button>
        <button class="icon-btn" id="imp-none" type="button" title="${esc(t('import_select_none'))}" aria-label="${esc(t('import_select_none'))}"><span class="material-symbols-outlined">deselect</span></button>
      </div>
    </div>
    <div class="list imp-list stagger">
      ${tracks
        .map(
          (tr, i) => `
        <label class="imp-row ${isExisting(tr) ? 'is-existing' : ''}" data-i="${i}">
          <input class="imp-check" type="checkbox" data-uid="${esc(tr.uid)}" ${isExisting(tr) ? 'disabled' : 'checked'}>
          <span class="imp-mark"><span class="material-symbols-outlined">check</span></span>
          <div class="list-art list-art-fallback">${
            tr.art
              ? `<img src="${esc(tr.art)}" alt="" loading="lazy" onerror="this.remove()">`
              : `<span class="material-symbols-outlined">music_note</span>`
          }</div>
          <div class="list-main">
            <div class="list-title">${esc(tr.title)}</div>
            <div class="list-sub">${esc(tr.artist)}${tr.album ? ' — ' + esc(tr.album) : ''}</div>
          </div>
          ${isExisting(tr) ? `<span class="imp-badge">${esc(t('import_exists'))}</span>` : ''}
          <span class="imp-dur">${tr.duration ? fmtTime(tr.duration) : ''}</span>
        </label>`
        )
        .join('')}
    </div>
    ${
      canAdd
        ? `<div class="imp-actions reveal">
        <button class="icon-btn icon-btn-lg" id="imp-add" type="button" title="${esc(t('import_add'))}">
          <span class="material-symbols-outlined">favorite</span><i class="icon-badge" id="imp-add-label"></i>
        </button>
      </div>`
        : `<div class="page-sub" style="margin-top:16px">${esc(t('import_all_exists'))}</div>`
    }`;

  const boxes = [...body.querySelectorAll('.imp-check')];
  const label = body.querySelector('#imp-add-label');
  const sync = () => {
    const n = boxes.filter((b) => b.checked && !b.disabled).length;
    if (label) label.textContent = n ? String(n) : '';
    const add = body.querySelector('#imp-add');
    if (add) {
      add.disabled = n === 0;
      add.title = `${t('import_add')} (${n})`;
    }
  };
  boxes.forEach((b) => b.addEventListener('change', sync));
  body.querySelector('#imp-all')?.addEventListener('click', () => {
    boxes.forEach((b) => {
      if (!b.disabled) b.checked = true;
    });
    sync();
  });
  body.querySelector('#imp-none')?.addEventListener('click', () => {
    boxes.forEach((b) => (b.checked = false));
    sync();
  });
  sync();

  body.querySelector('#imp-add')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const chosen = boxes.filter((b) => b.checked && !b.disabled).map((b) => b.dataset.uid);
    const picked = tracks.filter((t) => chosen.includes(t.uid));
    if (!picked.length) return;
    btn.disabled = true;
    let added = 0;
    for (const t of picked) {
      try {
        const r = await window.duopi.favorites.toggle(t);
        app.favorites = r.favorites;
        added++;
      } catch (err) {
        console.warn('[import]', err);
      }
    }
    setSettings(await window.duopi.settings.get().catch(() => app.settings));
    toast(`${t('import_added')}: ${added}`, 'favorite');
    navigate('favorites');
  });
}

/* ═══════════════════ НАСТРОЙКИ ═══════════════════ */

function renderSettings() {
  const host = viewHost();
  const s = app.settings;
  const src = s.sources || {};
  const tg = app.tg || {};

  host.innerHTML = `
    <div class="page-head reveal">
      <div>
        <h1 class="page-title">${esc(t('settings_title'))}</h1>
        <div class="page-sub">${esc(t('settings_sub'))}</div>
      </div>
    </div>

    <nav class="settings-tabs reveal" id="settings-tabs">
      ${[
        ['profile', 'account_circle'],
        ['appearance', 'palette'],
        ['playback', 'play_circle'],
        ['language', 'translate'],
        ['sources', 'tune'],
        // боковой панели на телефоне нет — вкладки «Панель» не показываем
        ...(!window.duopi.__bridge ? [['sidebar', 'left_panel_open']] : []),
        ['system', 'settings'],
      ]
        .map(
          ([id, icon]) => `
        <button class="settings-tab ${id === (app.settingsTab || 'profile') ? 'on' : ''}" data-set-tab="${id}" type="button">
          <span class="material-symbols-outlined">${icon}</span>${esc(t('tab_' + id))}
        </button>`
        )
        .join('')}
    </nav>

    <div class="settings stagger">

      <!-- 1. профиль: вход уже выполнен -->
      <section class="set-card" data-tab="profile">
        <div class="set-head"><span class="material-symbols-outlined">account_circle</span><h3>${esc(t('profile'))}</h3></div>
        <div class="set-body">
          <div class="profile-row">
            <span class="profile-avatar">${tg.photo ? `<img src="${tg.photo}" alt="">` : `<span class="material-symbols-outlined">person</span>`}</span>
            <div class="profile-meta">
              <b>${esc(tg.firstName || tg.username || 'duopi')}</b>
              ${tg.username ? `<div class="handle">@${esc(tg.username)}${hasCrown(tg) ? ' ' + CROWN : ''}</div>` : ''}
              <i>${tg.connected ? esc(t('profile_sync_hint')) : esc(t('profile_offline'))}</i>
            </div>
            ${tg.connected ? `<button class="btn btn-ghost" id="tg-logout" type="button">${esc(t('logout'))}</button>` : ''}
          </div>
          ${
            tg.connected
              ? ''
              : `<div style="margin-top:12px"><button class="btn btn-primary" id="tg-login" type="button">${esc(t('tg_login'))}</button><div id="tg-live"></div></div>`
          }
        </div>
      </section>

      <!-- 1.1 Telegram-бот: статус, управление, лайки -->
      <section class="set-card" data-tab="profile">
        <div class="set-head"><span class="material-symbols-outlined">smart_toy</span><h3>${esc(t('tg_bot_block'))}</h3></div>
        <div class="set-desc">${esc(t('tg_bot_hint'))}</div>
        <div class="set-body">
          <div class="set-row">
            <div>
              <div class="label">${tg.connected ? esc(t('tg_status_on')) : esc(t('tg_status_off'))}</div>
              <div class="hint">${tg.connected && tg.chatId ? 'ID ' + esc(String(tg.chatId)) : '@duopimusic_bot'}</div>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end">
              <button class="btn btn-ghost" id="tg-open" type="button"><span class="material-symbols-outlined">open_in_new</span>${esc(t('tg_open_bot'))}</button>
            </div>
          </div>
          ${
            window.duopi.__bridge
              ? '' // управление через бота — только на десктопе
              : `<div class="set-row">
            <div>
              <div class="label">${esc(t('tg_remote'))}</div>
              <div class="hint">${esc(t('tg_remote_hint'))}</div>
            </div>
            <button class="switch ${s.tgRemote !== false ? 'on' : ''}" id="sw-tgremote" type="button"></button>
          </div>`
          }
          <div class="set-row">
            <div>
              <div class="label">${esc(t('tg_skip_login'))}</div>
              <div class="hint">${esc(t('tg_skip_login_hint'))}</div>
            </div>
            <button class="switch ${s.guest ? 'on' : ''}" id="sw-guest" type="button"></button>
          </div>
        </div>
      </section>

      <!-- 2. оформление: темы, акцент, прозрачность, анимации -->
      <section class="set-card" data-tab="appearance">
        <div class="set-head"><span class="material-symbols-outlined">palette</span><h3>${esc(t('appearance'))}</h3></div>
        <div class="set-desc">${esc(t('appearance_desc'))}</div>
        <div class="set-body">
          <div class="theme-cards" id="theme-cards">
            ${['dark', 'light', 'white', 'gray', 'amoled', 'navy', 'forest', 'wine', 'lite', 'system']
              .map(
                (th) => `
              <button class="theme-card ${s.theme === th ? 'on' : ''}" data-theme-pick="${th}" type="button">
                <div class="theme-preview ${th}"></div>
                <div class="name">${esc(t('theme_' + th))}<span class="material-symbols-outlined">check_circle</span></div>
              </button>`
              )
              .join('')}
          </div>
          <div>
            <div class="side-title" style="margin-bottom:10px">${esc(t('accent'))}</div>
            <div class="swatches" id="swatches">
              ${Object.keys(SWATCH_COLORS)
                .map((a) => `<button class="swatch ${s.accent === a ? 'on' : ''} ${a === 'black' && !isLightTheme(s.theme) ? 'off' : ''}" data-accent-pick="${a}" type="button" style="background:var(--sw1)" data-sw="${a}"></button>`)
                .join('')}
            </div>
          </div>
          <div class="set-row">
            <div>
              <div class="label">${esc(t('anim_speed'))}</div>
              <div class="hint">${esc(t('anim_speed_hint'))}</div>
            </div>
            <div class="inline-range">
              <input class="range" id="anim-speed" type="range" min="0.25" max="1" step="0.05"
                     value="${(() => { const v = Number(s.animSpeed); return Number.isFinite(v) ? Math.min(1, Math.max(0.25, v)) : 0.55; })()}">
              <span class="range-val" id="anim-speed-val"></span>
            </div>
          </div>
          <div class="set-row">
            <div>
              <div class="label">${esc(t('icon_only'))}</div>
              <div class="hint">${esc(t('icon_only_hint'))}</div>
            </div>
            <button class="switch ${s.iconOnly ? 'on' : ''}" id="sw-icononly" type="button"></button>
          </div>
        </div>
      </section>

      <!-- 3. язык -->
      <section class="set-card" data-tab="language">
        <div class="set-head"><span class="material-symbols-outlined">translate</span><h3>${esc(t('language'))}</h3></div>
        <div class="set-desc">${esc(t('language_desc'))}</div>
        <div class="set-body">
          <div class="lang-cards" id="lang-cards">
            ${LANGS.map(
              (l) => `
              <button class="lang-card ${getLang() === l.code ? 'on' : ''}" data-lang-pick="${l.code}" type="button">
                <span class="lang-flag">${flagHTML(l.code)}</span>
                <span><span class="lang-name">${esc(l.name)}</span><br><span class="lang-native">${esc(l.native)}</span></span>
                <span class="material-symbols-outlined" style="margin-left:auto;color:var(--accent);opacity:${getLang() === l.code ? 1 : 0}">check_circle</span>
              </button>`
            ).join('')}
          </div>
        </div>
      </section>

      <!-- 3.5 воспроизведение -->
      <section class="set-card" data-tab="playback">
        <div class="set-head"><span class="material-symbols-outlined">play_circle</span><h3>${esc(t('playback'))}</h3></div>
        <div class="set-desc">${esc(t('playback_desc'))}</div>
        <div class="set-body">
          <div class="set-row">
            <div>
              <div class="label">${esc(t('history_on'))}</div>
              <div class="hint">${esc(t('history_on_hint'))}</div>
            </div>
            <button class="switch ${s.historyOn !== false ? 'on' : ''}" id="sw-history" type="button"></button>
          </div>
          ${
            window.duopi.__bridge
              ? '' // панели истории на телефоне нет — история на главной
              : `<div class="set-row">
            <div>
              <div class="label">${esc(t('side_history'))}</div>
              <div class="hint">${esc(t('side_history_hint'))}</div>
            </div>
            <button class="switch ${s.sideHistory !== false ? 'on' : ''}" id="sw-sidehistory" type="button"></button>
          </div>`
          }
          <div class="set-row">
            <div>
              <div class="label">${esc(t('auto_download'))}</div>
              <div class="hint">${esc(t('auto_download_hint'))}</div>
            </div>
            <button class="switch ${s.autoDownload ? 'on' : ''}" id="sw-autodl" type="button"></button>
          </div>
          <div class="set-row">
            <div>
              <div class="label">${esc(t('compact'))}</div>
              <div class="hint">${esc(t('compact_hint'))}</div>
            </div>
            <button class="switch ${s.compact ? 'on' : ''}" id="sw-compact" type="button"></button>
          </div>
          ${
            window.duopi.__bridge
              ? '' // «уведомлять бота» — функция десктопа
              : `<div class="set-row">
            <div>
              <div class="label">${esc(t('tg_notify'))}</div>
              <div class="hint">${esc(t('tg_notify_hint'))}</div>
            </div>
            <button class="switch ${s.tgNotify ? 'on' : ''}" id="sw-tgnotify" type="button"></button>
          </div>`
          }
        </div>
      </section>

      <!-- 4. источники -->
      <section class="set-card" data-tab="sources">
        <div class="set-head"><span class="material-symbols-outlined">tune</span><h3>${esc(t('src_title'))}</h3></div>
        <div class="set-desc">${esc(t('src_desc'))}</div>
        <div class="set-body">
          ${['youtube', 'spotify', 'soundcloud', 'web', 'ng']
            .map(
              (k) => `
            <div class="src-row ${s.guest ? 'locked' : ''}" ${s.guest ? `title="${esc(t('no_login_access'))}" data-locked="${esc(t('no_login_access'))}"` : ''}>
              <div class="src-ico ${k}">${sourceIcon(k)}</div>
              <div class="src-main">
                <div class="src-name">${esc(t('src_' + k))}</div>
                <div class="src-hint">${esc(t('src_' + k + '_hint'))}</div>
              </div>
              <button class="switch ${src[k] !== false ? 'on' : ''}" data-src="${k}" type="button" ${s.guest ? 'disabled' : ''}></button>
            </div>`
            )
            .join('')}
        </div>
      </section>

      <!-- 5. система -->
      <section class="set-card" data-tab="system">
        <div class="set-head"><span class="material-symbols-outlined">computer</span><h3>${esc(t('system'))}</h3></div>
        <div class="set-desc">${esc(t('system_desc'))}</div>
        <div class="set-body">
          ${
            window.duopi.__reconnect
              ? `<div class="set-row">
            <div>
              <div class="label">${esc(t('pc_connect'))}</div>
              <div class="hint" id="pc-connect-hint">${esc(window.duopi.__offline?.() ? t('pc_offline_hint') : t('pc_online_hint'))}</div>
            </div>
            <button class="btn btn-ghost" id="btn-reconnect" type="button"><span class="material-symbols-outlined">lan</span>${esc(t('pc_connect_btn'))}</button>
          </div>`
              : ''
          }
          ${
            window.duopi.__bridge
              ? '' // на телефоне автозапуск вместе с системой не включаем
              : `<div class="set-row">
            <div>
              <div class="label">${esc(t('autolaunch'))}</div>
              <div class="hint">${esc(t('autolaunch_hint'))}</div>
            </div>
            <button class="switch ${s.autolaunch ? 'on' : ''}" id="sw-autolaunch" type="button"></button>
          </div>
          <div class="set-row">
            <div>
              <div class="label">${esc(t('close_tray'))}</div>
              <div class="hint">${esc(t('close_tray_hint'))}</div>
            </div>
            <button class="switch ${s.closeToTray ? 'on' : ''}" id="sw-closetotray" type="button"></button>
          </div>`
          }
          <div class="set-row">
            <div>
              <div class="label">${esc(t('service_check'))}</div>
              <div class="hint">${esc(t('service_check_hint'))}</div>
            </div>
            <button class="switch ${s.serviceCheck !== false ? 'on' : ''}" id="sw-servicecheck" type="button"></button>
          </div>
          <div class="set-row">
            <div>
              <div class="label">${esc(t('service_check_now'))}</div>
              <div class="hint" id="svc-hint">${esc(t('service_check_hint'))}</div>
            </div>
            <button class="btn btn-ghost" id="svc-check" type="button"><span class="material-symbols-outlined">network_check</span><span id="svc-check-label">${esc(t('service_check_now'))}</span></button>
          </div>
        </div>
      </section>

      <!-- 5.5 боковая панель -->
      <section class="set-card" data-tab="sidebar">
        <div class="set-head"><span class="material-symbols-outlined">left_panel_open</span><h3>${esc(t('side_settings'))}</h3></div>
        <div class="set-desc">${esc(t('side_settings_desc'))}</div>
        <div class="set-body">
          <div class="set-row">
            <div>
              <div class="label">${esc(t('side_pos'))}</div>
              <div class="hint">${esc(t('side_pos_hint'))}</div>
            </div>
            <div class="seg" id="side-pos"></div>
          </div>
          <div class="set-row">
            <div>
              <div class="label">${esc(t('side_width'))}</div>
              <div class="hint">190–440 px</div>
            </div>
            <div class="inline-range">
              <input class="range" id="side-w-range" type="range" min="190" max="440" step="1" value="${(() => { const w = Number(s.sidebarW); return w >= 190 && w <= 440 ? Math.round(w) : 236; })()}">
              <span class="range-val" id="side-w-val"></span>
            </div>
          </div>
          <div class="set-row">
            <div>
              <div class="label">${esc(t('side_show_profile'))}</div>
              <div class="hint">${esc(t('side_show_profile_hint'))}</div>
            </div>
            <button class="switch ${s.sideProfile !== false ? 'on' : ''}" id="sw-sideprofile" type="button"></button>
          </div>
          <div class="set-row">
            <div>
              <div class="label">${esc(t('side_start_collapsed'))}</div>
              <div class="hint">${esc(t('side_start_collapsed_hint'))}</div>
            </div>
            <button class="switch ${s.sidebarCollapsed ? 'on' : ''}" id="sw-sidecollapsed" type="button"></button>
          </div>
          <div class="set-row" id="row-sidehover${s.sidebarCollapsed ? '' : ' is-disabled'}">
            <div>
              <div class="label">${esc(t('side_hover'))}</div>
              <div class="hint">${esc(t('side_hover_hint'))}</div>
            </div>
            <button class="switch ${s.sideHover !== false ? 'on' : ''}" id="sw-sidehover" type="button"></button>
          </div>
        </div>
      </section>

      <!-- 6. о приложении -->
      <section class="set-card" data-tab="system">
        <div class="set-head"><span class="material-symbols-outlined">info</span><h3>${esc(t('about'))}</h3></div>
        <div class="set-body">
          <div class="about">
            <div class="meta">
              <b>duopi</b>
              <div>${esc(t('version'))} ${esc(prettyVersion(app.info?.version))}</div>
              <div>${esc(t('made_with'))} 🎧</div>
            </div>
          </div>
          <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:flex-end">
            <button class="btn btn-ghost" id="about-tg" type="button">
              <span class="material-symbols-outlined">send</span>${esc(t('tg_channel'))}
            </button>
            <button class="btn btn-ghost" id="reset-settings" type="button" style="color:#f87171;border-color:rgba(248,113,113,.35)">
              <span class="material-symbols-outlined">restart_alt</span>${esc(t('reset_settings'))}
            </button>
          </div>
        </div>
      </section>
    </div>`;

  bindSettings(host);
}

function applySettingsTab(host) {
  let tab = app.settingsTab || 'profile';
  // вкладки «Панель» на телефоне нет — откатываемся на оформление
  if (window.duopi.__bridge && tab === 'sidebar') tab = 'appearance';
  host.querySelectorAll('[data-set-tab]').forEach((b) => b.classList.toggle('on', b.dataset.setTab === tab));
  host.querySelectorAll('.set-card').forEach((c) => {
    c.hidden = (c.dataset.tab || 'profile') !== tab;
    if (!c.hidden) {
      c.classList.remove('reveal');
      void c.offsetWidth;
      c.classList.add('reveal');
    }
  });
}

function bindSettings(host) {
  const s = app.settings || {};
  // вкладки настроек
  app.settingsTab = app.settingsTab || 'profile';
  host.querySelectorAll('[data-set-tab]').forEach((b) =>
    b.addEventListener('click', () => {
      app.settingsTab = b.dataset.setTab;
      applySettingsTab(host);
      window.duopi.settings.set({ settingsTab: b.dataset.setTab })
        .then((st) => {
          app.settings = st;
          setSettings(st);
        })
        .catch(() => {});
    })
  );
  applySettingsTab(host);

  // новые переключатели (воспроизведение)
  const toggleNew = (id, key) => {
    host.querySelector(id)?.addEventListener('click', async (e) => {
      const el = e.currentTarget;
      const on = !el.classList.contains('on');
      el.classList.toggle('on', on);
      await saveSettings({ [key]: on });
      applyVisuals(app.settings);
      if (key === 'sideHistory') renderSideHistory();
      if (['sideProfile', 'sidebarCollapsed', 'sideHover'].includes(key)) applySidebar();
      // гостевой режим меняет доступность музыкальных сервисов:
      // перерисовываем настройки, чтобы источники сразу затемнились/ожили
      if (key === 'guest') {
        toast(on ? t('tg_skip_login') : t('tg_login'), on ? 'person_off' : 'person');
        renderSettings();
      }
    });
  };
  toggleNew('#sw-history', 'historyOn');
  toggleNew('#sw-sidehistory', 'sideHistory');
  toggleNew('#sw-autodl', 'autoDownload');
  toggleNew('#sw-compact', 'compact');
  toggleNew('#sw-tgnotify', 'tgNotify');
  toggleNew('#sw-tgremote', 'tgRemote');
  toggleNew('#sw-guest', 'guest');
  toggleNew('#sw-servicecheck', 'serviceCheck');
  toggleNew('#sw-sideprofile', 'sideProfile');
  toggleNew('#sw-sidecollapsed', 'sidebarCollapsed');
  toggleNew('#sw-sidehover', 'sideHover');
  toggleNew('#sw-icononly', 'iconOnly');
  toggleNew('#sw-closetotray', 'closeToTray');

  // Telegram-бот: открыть
  host.querySelector('#tg-open')?.addEventListener('click', () =>
    window.duopi.shell.open('https://t.me/duopimusic_bot')
  );

  // мобильный мост: подключение к компьютеру из настроек
  host.querySelector('#btn-reconnect')?.addEventListener('click', () => {
    window.duopi.__reconnect?.();
  });

  // проверка источников по кнопке
  host.querySelector('#svc-check')?.addEventListener('click', async () => {
    const label = host.querySelector('#svc-check-label');
    const hint = host.querySelector('#svc-hint');
    if (label) label.textContent = t('service_checking');
    try {
      const res = await window.duopi.services.check();
      const names = { youtube: 'YouTube', spotify: 'Spotify', soundcloud: 'SoundCloud', web: 'Deezer', ng: 'Newgrounds' };
      const bad = Object.entries(res || {})
        .filter(([, r]) => !r.ok)
        .map(([k]) => names[k] || k);
      if (hint) hint.textContent = bad.length ? '⚠ ' + bad.join(', ') : t('service_check_ok');
      toast(bad.length ? '⚠ ' + bad.join(', ') : t('service_check_ok'), bad.length ? 'error' : 'check_circle');
    } catch {
      if (hint) hint.textContent = t('service_check_fail');
    }
    if (label) label.textContent = t('service_check_now');
  });

  // боковая панель: позиция и ширина
  const posSeg = host.querySelector('#side-pos');
  if (posSeg) {
    segmented(
      posSeg,
      [
        { v: 'left', label: t('side_left') },
        { v: 'right', label: t('side_right') },
      ],
      s.sidePos === 'right' ? 'right' : 'left',
      async (v) => {
        await saveSettings({ sidePos: v });
        applySidebar();
      }
    );
  }
  const wRange = host.querySelector('#side-w-range');
  if (wRange) {
    const wVal = host.querySelector('#side-w-val');
    const paint = () => {
      const w = Math.round(wRange.value);
      wRange.style.setProperty('--val', ((w - 190) / (440 - 190)) * 100 + '%');
      if (wVal) wVal.textContent = w + ' px';
      document.documentElement.style.setProperty('--sidebar-w', w + 'px');
    };
    paint();
    wRange.addEventListener('input', paint);
    wRange.addEventListener('change', async () => {
      await saveSettings({ sidebarW: Math.round(wRange.value) });
      applySidebar();
    });
  }

  const swatches = host.querySelector('#swatches');
  // на тёмных темах чёрный акцент невидим — отключаем его
  const refreshSwatches = () => {
    swatches?.querySelectorAll('[data-sw]').forEach((x) =>
      x.classList.toggle('off', x.dataset.sw === 'black' && !isLightTheme(app.settings.theme))
    );
  };
  refreshSwatches();

  // тема
  host.querySelectorAll('[data-theme-pick]').forEach((b) =>
    b.addEventListener('click', async () => {
      await saveSettings({ theme: b.dataset.themePick });
      // чёрный акцент остался, а тема стала тёмной — переключаем на серый
      if (app.settings.accent === 'black' && !isLightTheme(app.settings.theme)) {
        await saveSettings({ accent: 'gray' });
      }
      applyTheme(app.settings.theme, app.settings.accent);
      host.querySelectorAll('[data-theme-pick]').forEach((x) => x.classList.toggle('on', x === b));
      swatches?.querySelectorAll('[data-accent-pick]').forEach((x) =>
        x.classList.toggle('on', x.dataset.accentPick === app.settings.accent)
      );
      refreshSwatches();
    })
  );

  // акцент
  swatches?.querySelectorAll('[data-sw]').forEach((b) => {
    const a = b.dataset.sw;
    b.style.setProperty('--sw1', SWATCH_COLORS[a][0]);
    b.style.setProperty('--sw2', SWATCH_COLORS[a][1]);
    b.addEventListener('click', async () => {
      if (a === 'black' && !isLightTheme(app.settings.theme)) return;
      await saveSettings({ accent: a });
      applyTheme(app.settings.theme, app.settings.accent);
      swatches.querySelectorAll('[data-accent-pick]').forEach((x) => x.classList.toggle('on', x === b));
    });
  });

  // язык
  host.querySelectorAll('[data-lang-pick]').forEach((b) =>
    b.addEventListener('click', async () => {
      await saveSettings({ lang: b.dataset.langPick });
      applyLang(app.settings.lang);
      renderSettings();
      renderNav();
      renderSidebar();
      toast(b.dataset.langPick === 'ru' ? 'Язык изменён' : 'Language changed');
    })
  );

  // автозапуск
  host.querySelector('#sw-autolaunch')?.addEventListener('click', async (e) => {
    const el = e.currentTarget;
    el.classList.toggle('disabled');
    const on = await window.duopi.autolaunch.set(!app.settings.autolaunch);
    app.settings.autolaunch = !!on;
    el.classList.toggle('on', !!on);
    el.classList.remove('disabled');
  });

  // источники
  host.querySelectorAll('[data-src]').forEach((b) =>
    b.addEventListener('click', async () => {
      if (app.settings?.guest) {
        // гостевой режим: сервисы затемнены и недоступны без входа
        toast(t('no_login_access'), 'info');
        return;
      }
      const key = b.dataset.src;
      const next = { ...(app.settings.sources || {}) };
      next[key] = !(next[key] !== false);
      if (Object.values(next).every((v) => v === false)) {
        toast(t('src_desc'), 'info');
        return;
      }
      await saveSettings({ sources: next });
      b.classList.toggle('on', next[key]);
      renderSidebar();
      app.searchResults = null;
      toast(`${SOURCE_META[key].label}: ${next[key] ? 'on' : 'off'}`);
    })
  );

  // регулятор скорости анимаций: 0.25 — самые медленные и плавные, 1 — выкл.
  // Отдельный тумблер «Анимации» убран: скорость полностью им управляет.
  const asRange = host.querySelector('#anim-speed');
  if (asRange) {
    const asVal = host.querySelector('#anim-speed-val');
    const multOf = (v) => Math.pow((1 - v) / 0.75, 2) * 2.2 + 0.1;
    const paint = () => {
      const v = Math.min(1, Math.max(0.25, Number(asRange.value)));
      asRange.style.setProperty('--val', ((v - 0.25) / 0.75) * 100 + '%');
      if (asVal) asVal.textContent = v >= 1 ? t('anim_off') : v.toFixed(2);
      document.documentElement.style.setProperty('--anim-mult', String(Math.round(multOf(v) * 100) / 100));
      document.documentElement.classList.toggle('reduce-motion', v >= 1);
    };
    paint();
    asRange.addEventListener('input', paint);
    asRange.addEventListener('change', async () => {
      const v = Math.min(1, Math.max(0.25, Number(asRange.value)));
      await saveSettings({ animSpeed: v });
      applyVisuals(app.settings);
    });
  }

  // профиль: выход из аккаунта (вход — через кнопку, если сеанс не активен)
  host.querySelector('#tg-logout')?.addEventListener('click', async () => {
    await disconnectBot();
    app.tg = { connected: false, code: null, username: '', firstName: '', botName: '' };
    renderProfile();
    renderSettings();
    toast(t('logout'), 'logout');
  });
  host.querySelector('#tg-login')?.addEventListener('click', async (ev) => {
    const live = host.querySelector('#tg-live');
    const btn = ev.currentTarget;
    // пока ждём ключ, кнопка выключена: повторный клик пересоздал бы код
    // и показанный в интерфейсе стал бы недействительным
    btn.disabled = true;
    try {
      const info = await startBot('');
      app.tg = { connected: false, code: info.code, username: '', firstName: '', botName: info.botName };
      live.innerHTML = `
        <div class="tg-status" style="margin-top:10px">
          <span class="dot"></span>
          <div><b>@${esc(info.username)}</b> — ${esc(t('tg_send_code'))}</div>
        </div>
        <div class="tg-code">${esc(info.code)}</div>
        <div class="tg-wait"><span class="spinner"></span>${esc(t('tg_wait'))}</div>`;
    } catch (err) {
      live.innerHTML = `<div class="tg-status" style="border-color:rgba(239,68,68,.4)"><span class="dot" style="background:#ef4444"></span><div>${esc(err.message || '')}</div></div>`;
    } finally {
      btn.disabled = false;
    }
  });

  host.querySelector('#about-tg')?.addEventListener('click', () => {
    window.duopi.shell.open('https://t.me/duopi_music');
  });

  host.querySelector('#reset-settings')?.addEventListener('click', async () => {
    if (!window.confirm(t('reset_confirm'))) return;
    try {
      await window.duopi.settings.reset();
    } catch (e) {
      toast(e?.message || 'Error', 'error');
    }
  });
}

export const SWATCH_COLORS = {
  // фиолетовая палитра (violet/indigo/fuchsia) убрана по запросу —
  // старые сохранения мигрируют в синий (см. applyTheme и settings:get)
  blue: ['#3b82f6', '#38bdf8'],
  cyan: ['#06b6d4', '#34d399'],
  rose: ['#f43f5e', '#fb923c'],
  amber: ['#f59e0b', '#f43f5e'],
  emerald: ['#10b981', '#22d3ee'],
  pink: ['#ec4899', '#f472b6'],
  orange: ['#f97316', '#fbbf24'],
  lime: ['#84cc16', '#22d3ee'],
  teal: ['#14b8a6', '#3b82f6'],
  crimson: ['#ef4444', '#f59e0b'],
  sky: ['#0ea5e9', '#38bdf8'],
  gold: ['#eab308', '#f97316'],
  // белые, серые и другие тёмные
  white: ['#f5f5f7', '#94a3b8'],
  gray: ['#9ca3af', '#4b5563'],
  steel: ['#94a3b8', '#475569'],
  navy: ['#60a5fa', '#1e3a8a'],
  forest: ['#4ade80', '#14532d'],
  wine: ['#fb7185', '#7f1d1d'],
};

/* ═══════════ VIP-корона: аккаунты, у которых она есть ═══════════
   username могут меняться — поэтому смотрим и на список ников, и на userId */
const CROWN_USERS = ['avetisyarthur', 'gp_5294'];
const CROWN_IDS = [8659214827];
const CROWN = '<span class="crown" title="VIP">👑</span>';

function hasCrown(tg) {
  if (!tg) return false;
  const u = String(tg.username || '').toLowerCase().replace(/^@/, '');
  if (u && CROWN_USERS.includes(u)) return true;
  return !!(tg.chatId && CROWN_IDS.includes(Number(tg.chatId)));
}

/* светлая тема? (для неё допустим чёрный акцент) */
function isLightTheme(th) {
  const eff = th === 'system' ? app.info?.systemTheme || 'dark' : th;
  return eff === 'light' || eff === 'white';
}

/* имя для приветствия на главной */
function profileName() {
  const tg = app.tg || app.settings?.tg || {};
  return tg.firstName || tg.username || t('listener');
}

/* ═══════════════════ общие обработчики списков ═══════════════════ */

function bindList(host, items) {
  register(items);
  const mobile = !!window.duopi.__bridge;
  host.querySelectorAll('.list-item').forEach((row) => {
    const track = getTrack(row.dataset.uid);
    if (!track) return;
    row.addEventListener('click', (e) => {
      // кнопка на обложке: play/pause у текущего трека, иначе включение
      if (e.target.closest('.art-play')) {
        e.stopPropagation();
        if (player.current()?.uid === track.uid) player.toggle();
        else player.playTrack(track, items);
        updatePlayingMarks();
        return;
      }
      // На телефоне по названию/исполнителю включается трек; на ПК —
      // как раньше, открывается страница альбома или исполнителя.
      const opener = e.target.closest('[data-open-album], [data-open-artist]');
      if (e.target.closest('button') && !(mobile && opener)) return;
      player.playTrack(track, items);
      updatePlayingMarks();
    });
    row.querySelector('[data-fav]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleFav(track);
    });
    row.querySelector('[data-queue]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      player.addToQueue(track);
      toast(t('added_queue'), 'playlist_add');
    });
    row.querySelector('[data-open]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (track.link) window.duopi.shell.open(track.link);
    });
    row.querySelector('[data-download]')?.addEventListener('click', async (e) => {
      e.stopPropagation();
      await downloadTrack(track, e.currentTarget);
    });
    row.querySelector('[data-open-artist]')?.addEventListener('click', (e) => {
      if (mobile) return; // на телефоне название/исполнитель — это включение трека
      e.stopPropagation();
      openArtistPage(track.artist);
    });
    row.querySelector('[data-open-album]')?.addEventListener('click', (e) => {
      if (mobile) return;
      e.stopPropagation();
      openAlbumPage(track);
    });
  });
  // список только что перерисован — вернуть метку «сейчас играет»:
  // без неё после возврата из настроек кнопка паузы на треке терялась
  updatePlayingMarks();
  updateFavMarks();
}

/**
 * Трек в избранном? Сверяем и uid, и имя+исполнителя: один и тот же трек
 * из другого источника считается лайкнутым — сердечко горит везде.
 */
function isFavored(track) {
  if (!track) return false;
  const key = favKey(track);
  return app.favorites.some((f) => f.uid === track.uid || favKey(f) === key);
}

export async function toggleFav(track) {
  // уже лайкнут из другого источника (то же имя + исполнитель) — снимаем
  // лайк со всех копий, иначе он «светился» бы залитым в других источниках
  const key = favKey(track);
  const onByUid = app.favorites.some((f) => f.uid === track.uid);
  const twins = onByUid ? [] : app.favorites.filter((f) => favKey(f) === key);
  if (twins.length) {
    for (const tw of twins) {
      const r = await window.duopi.favorites.toggle(tw).catch(() => null);
      if (r) app.favorites = r.favorites;
      offline.removeTrack(tw.uid).catch(() => {});
    }
    toast(t('fav_removed'), 'heart_broken');
    if (app.view === 'favorites') renderFavorites();
    updateFavMarks();
    updatePlayer();
    pushLikes();
    return;
  }
  const res = await window.duopi.favorites.toggle(track);
  app.favorites = res.favorites;
  // автоофлайн: только что добавленное в избранное скачиваем в кэш
  if (res.added && app.settings?.autoDownload) {
    downloadTrack(track, null);
  }
  // убрали из избранного — убираем и скачанную копию, иначе трек
  // «оставался» на другом устройстве вместе с файлом в кэше
  if (!res.added) offline.removeTrack(track.uid).catch(() => {});
  toast(res.added ? t('fav_added') : t('fav_removed'), res.added ? 'favorite' : 'heart_broken');
  if (app.view === 'favorites') renderFavorites();
  updateFavMarks(); // сердечко в строках переключается сразу, без перерисовки
  updatePlayer();
  pushLikes(); // лайк уходит в аккаунт Telegram — доступен на любом устройстве
}

/* ═════════ синхронизация лайков с аккаунтом Telegram ═════════ */

/** Отправить текущие лайки в хранилище бота (привязка к chatId) */
async function pushLikes() {
  if (!app.tg?.connected) return;
  try {
    await window.duopi.tg.likesSet(app.favorites);
  } catch (e) {
    console.warn('[likes] push failed', e);
  }
}

/** Загрузить лайки аккаунта и объединить с локальными — одинаковые на всех устройствах */
export async function syncLikesFromBot(force) {
  if (!app.tg?.connected) return;
  // автоматическая синхронизация выключена в настройках — только по кнопке
  if (!force && app.settings?.tgLikesSync === false) return;
  try {
    // force — пропустить кэш: на телефоне источник истины — закреплённое
    // сообщение бота, тянем его свежим (на ПК аргумент игнорируется)
    const remote = (await window.duopi.tg.likesGet(force)) || [];
    // ядро уже вычистило удалённое (надгробия) из локального списка —
    // перечитываем его, иначе в памяти останется старая версия
    const local = (await window.duopi.favorites.list().catch(() => null)) || app.favorites;
    // у треков из аккаунта может не быть даты — восстанавливаем порядок,
    // иначе они всплывали бы не в том месте списка
    const now = Date.now();
    const ordered = remote.map((r, i) =>
      r && r.addedAt ? r : { ...(r || {}), addedAt: now - (remote.length - i) }
    );
    const have = new Set(local.map((f) => f.uid));
    const fresh = ordered.filter((r) => r && r.uid && !have.has(r.uid));
    const merged = fresh.length
      ? [...local, ...fresh].sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0))
      : local;
    const before = new Set(app.favorites.map((f) => f.uid));
    const changed =
      merged.length !== app.favorites.length || merged.some((f, i) => app.favorites[i]?.uid !== f.uid);
    if (changed) {
      app.favorites = merged;
      await saveSettings({ favorites: app.favorites });
      if (app.view === 'favorites') renderFavorites();
      updateFavMarks();
      updatePlayer();
      // пропавшие из избранного — убираем и их скачанные копии
      for (const f of merged) before.delete(f.uid);
      for (const uid of before) offline.removeTrack(uid).catch(() => {});
      if (app.view === 'favorites') renderDlActions(app.favorites).catch(() => {});
    }
    // локальные отправляем вперёд — аккаунт получает полный список
    await pushLikes();
  } catch (e) {
    console.warn('[likes] sync failed', e);
  }
}

/* ═══════════════════ боковая панель ═══════════════════ */

/* Плейлисты убраны по запросу: боковая панель показывает только историю. */
export function renderSidebar() {}

/** Открыть настройки на нужной вкладке */
export function setSettingsTab(tab) {
  app.settingsTab = tab;
  window.duopi.settings.set({ settingsTab: tab })
    .then((st) => {
      app.settings = st;
      setSettings(st);
    })
    .catch(() => {});
  navigate('settings');
}

/* ═══════════════════ плеер (бар) ═══════════════════ */

let built = false;

export function buildPlayer() {
  if (built) return;
  built = true;
  const host = document.getElementById('player');
  // на телефоне пустая карточка плеера не нужна — покажем её с первым треком
  const showNow = !window.duopi.__bridge || !!player.current();
  host.hidden = !showNow;
  document.getElementById('shell').classList.toggle('no-player', !showNow);

  host.innerHTML = `
    <div class="pl-progress"><span id="pl-progress-bar"></span></div>
    <div class="pl-left">
      <div class="pl-art-wrap">
        <div class="pl-art list-art-fallback" id="pl-art"><span class="material-symbols-outlined">music_note</span></div>
        <span class="eq paused" id="pl-eq"><i></i><i></i><i></i></span>
      </div>
      <div class="pl-meta">
        <button class="pl-title" id="pl-title" type="button">—</button>
        <div class="pl-sub"><button id="pl-sub" type="button"></button></div>
      </div>
      <button class="icon-btn" id="pl-fav" type="button" title="${t('favorites_title')}">
        <span class="material-symbols-outlined">favorite</span>
      </button>
    </div>

    <div class="pl-center">
      <div class="pl-controls">
        <button class="icon-btn" id="pl-shuffle" type="button" title="${t('shuffle')}">
          <span class="material-symbols-outlined">shuffle</span>
        </button>
        <button class="icon-btn" id="pl-prev" type="button" title="${t('prev')}">
          <span class="material-symbols-outlined">skip_previous</span>
        </button>
        <button class="pl-play" id="pl-play" type="button" title="${t('listen')}">
          <span class="material-symbols-outlined">play_arrow</span>
        </button>
        <button class="icon-btn" id="pl-next" type="button" title="${t('next')}">
          <span class="material-symbols-outlined">skip_next</span>
        </button>
        <button class="icon-btn" id="pl-repeat" type="button" title="${t('repeat')}">
          <span class="material-symbols-outlined">repeat</span>
        </button>
      </div>
      <div class="pl-seek">
        <span class="pl-time" id="pl-pos">0:00</span>
        <input class="range" id="pl-range" type="range" min="0" max="1000" value="0" step="1">
        <span class="pl-time" id="pl-dur">0:00</span>
      </div>
    </div>

    <div class="pl-right">
      <button class="icon-btn" id="pl-mute" type="button" title="${t('volume')}">
        <span class="material-symbols-outlined">volume_up</span>
      </button>
      <div class="pl-vol">
        <input class="range" id="pl-vol" type="range" min="0" max="100" value="85" step="1">
      </div>
      <button class="icon-btn" id="pl-lyrics" type="button" title="${t('lyrics_btn')}">
        <span class="material-symbols-outlined">lyrics</span>
      </button>
      <button class="icon-btn" id="pl-queue" type="button" title="${t('queue')}">
        <span class="material-symbols-outlined">queue_music</span>
      </button>
    </div>`;

  host.querySelector('#pl-play').addEventListener('click', () => player.toggle());
  host.querySelector('#pl-next').addEventListener('click', () => player.next());
  host.querySelector('#pl-prev').addEventListener('click', () => player.prev());
  host.querySelector('#pl-shuffle').addEventListener('click', () => player.setShuffle());
  host.querySelector('#pl-repeat').addEventListener('click', () => player.cycleRepeat());
  host.querySelector('#pl-mute').addEventListener('click', () => player.toggleMute());
  host.querySelector('#pl-fav').addEventListener('click', () => {
    const track = player.current();
    if (track) toggleFav(track);
  });
  host.querySelector('#pl-queue').addEventListener('click', () => toggleQueue(true));
  host.querySelector('#pl-lyrics').addEventListener('click', () => toggleLyrics());

  const range = host.querySelector('#pl-range');
  range.addEventListener('input', () => {
    const st = player.getState();
    const v = (range.value / 1000) * (st.duration || 0);
    range.style.setProperty('--val', (range.value / 10) + '%');
    host.querySelector('#pl-pos').textContent = fmtTime(v);
  });
  range.addEventListener('change', () => {
    const st = player.getState();
    player.seek((range.value / 1000) * (st.duration || 0));
  });

  const vol = host.querySelector('#pl-vol');
  vol.addEventListener('input', () => {
    // заливку двигаем мгновенно — без ожидания события от плеера
    vol.style.setProperty('--val', vol.value + '%');
    player.setVolume(vol.value / 100);
  });

  player.on('change', updatePlayer);
  player.on('change', updatePlayingMarks); // иконки play/pause на обложках
  player.on('volume', updateVolume);
  player.on('tick', updateProgress);
  player.on('tick', syncLyrics); // подсветка текущей строки текста
  player.on('change', onTrackChangeLyrics); // новый трек — перезагрузить текст
  buildLyricsOverlay();
  updatePlayer();
}

/* ——— Текст песни: оверлей с размытым фоном (LRCLIB) ——— */
const lyricsCache = new Map(); // uid → результат запроса
const lyricsView = { uid: null, lines: [], plain: '', idx: -1, synced: false, loading: false };

/* персистентный кэш текстов: один раз открытый текст работает и без интернета */
const LYRICS_LS_KEY = 'duopi_lyrics_v1';
function lyricsCacheKey(track) {
  return `${String(track.artist || '').toLowerCase().trim()}|${String(track.title || '').toLowerCase().trim()}`;
}
function readLyricsCache(key) {
  try {
    const all = JSON.parse(localStorage.getItem(LYRICS_LS_KEY)) || {};
    return all[key] && all[key].found ? all[key] : null;
  } catch {
    return null;
  }
}
function writeLyricsCache(key, res) {
  try {
    const all = JSON.parse(localStorage.getItem(LYRICS_LS_KEY)) || {};
    all[key] = { ...res, savedAt: Date.now() };
    const keys = Object.keys(all);
    if (keys.length > 150) {
      // память ограничена — выкидываем самые старые записи
      keys.sort((a, b) => (all[a].savedAt || 0) - (all[b].savedAt || 0));
      keys.slice(0, keys.length - 150).forEach((k) => delete all[k]);
    }
    localStorage.setItem(LYRICS_LS_KEY, JSON.stringify(all));
  } catch {
    /* переполнение localStorage — не страшно */
  }
}

function buildLyricsOverlay() {
  if (document.getElementById('lyrics-overlay')) return;
  const ov = document.createElement('div');
  ov.id = 'lyrics-overlay';
  ov.className = 'lyrics-overlay';
  ov.hidden = true;
  ov.innerHTML = `
    <div class="lyrics-inner">
      <button class="icon-btn lyrics-close" id="lyrics-close" type="button" title="${esc(t('lyrics_close'))}">
        <span class="material-symbols-outlined">close</span>
      </button>
      <div class="lyrics-cols">
        <div class="lyrics-left">
          <div class="lyrics-track" id="lyrics-track"></div>
          <div class="lyrics-lines" id="lyrics-lines"></div>
        </div>
        <div class="lyrics-right">
          <div class="lyrics-art" id="lyrics-art"></div>
        </div>
      </div>
    </div>`;
  document.body.appendChild(ov);
  ov.querySelector('#lyrics-close').addEventListener('click', () => toggleLyrics(false));
  ov.addEventListener('click', (e) => {
    if (e.target === ov) toggleLyrics(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !document.getElementById('lyrics-overlay').hidden) toggleLyrics(false);
  });
}

let lyricsCloseTimer = 0;

function toggleLyrics(force) {
  const ov = document.getElementById('lyrics-overlay');
  if (!ov) return;
  const open = force !== undefined ? !!force : ov.hidden;

  if (!open) {
    // закрытие: сначала анимация выхода, потом прячем оверлей
    if (ov.hidden || ov.classList.contains('closing')) return;
    clearTimeout(lyricsCloseTimer);
    ov.classList.add('closing');
    document.getElementById('shell')?.classList.remove('lyrics-open');
    lyricsCloseTimer = setTimeout(() => {
      ov.classList.remove('closing');
      ov.hidden = true;
    }, 380);
    return;
  }

  // открытие: отменяем незавершённое закрытие, если оно было
  clearTimeout(lyricsCloseTimer);
  ov.classList.remove('closing');
  ov.hidden = false;
  document.getElementById('shell')?.classList.add('lyrics-open');
  if (lyricsView.uid !== (player.current()?.uid || null)) {
    lyricsView.uid = null;
    loadLyricsForCurrent();
  } else {
    renderLyrics();
    syncLyrics(true);
  }
}

/* ═══════════════════ полноэкранное окно трека (телефон) ═══════════════════
   Открывается тапом по бару плеера: сверху большое превью песни,
   ниже название/исполнитель, бар прогресса и ряд управления
   (стоп/пуск, листание, текст песни, лайк). */

const npView = { uid: null, open: false };

function buildNowPlaying() {
  if (document.getElementById('now-playing')) return;
  const ov = document.createElement('div');
  ov.id = 'now-playing';
  ov.className = 'np';
  ov.hidden = true;
  ov.innerHTML = `
    <div class="np-bg" id="np-bg"></div>
    <div class="np-inner">
      <header class="np-head">
        <button class="icon-btn" id="np-close" type="button" title="${esc(t('lyrics_close'))}">
          <span class="material-symbols-outlined">keyboard_arrow_down</span>
        </button>
        <span class="np-kicker">${esc(t('now_playing'))}</span>
        <button class="icon-btn" id="np-queue" type="button" title="${esc(t('queue'))}">
          <span class="material-symbols-outlined">queue_music</span>
        </button>
      </header>

      <div class="np-art" id="np-art">
        <span class="material-symbols-outlined">music_note</span>
      </div>

      <div class="np-meta">
        <div class="np-title" id="np-title">—</div>
        <div class="np-sub" id="np-sub"></div>
      </div>

      <div class="np-seek">
        <input class="range" id="np-range" type="range" min="0" max="1000" value="0" step="1">
        <div class="np-times">
          <span id="np-pos">0:00</span>
          <span id="np-dur">0:00</span>
        </div>
      </div>

      <!-- основное управление: только иконки, без текста -->
      <div class="np-controls">
        <button class="icon-btn" id="np-shuffle" type="button" title="${esc(t('shuffle'))}">
          <span class="material-symbols-outlined">shuffle</span>
        </button>
        <button class="icon-btn" id="np-prev" type="button" title="${esc(t('prev'))}">
          <span class="material-symbols-outlined">skip_previous</span>
        </button>
        <button class="np-play" id="np-play" type="button" title="${esc(t('listen'))}">
          <span class="material-symbols-outlined">play_arrow</span>
        </button>
        <button class="icon-btn" id="np-next" type="button" title="${esc(t('next'))}">
          <span class="material-symbols-outlined">skip_next</span>
        </button>
        <button class="icon-btn" id="np-repeat" type="button" title="${esc(t('repeat'))}">
          <span class="material-symbols-outlined">repeat</span>
        </button>
      </div>

      <!-- второй ряд: важные действия, тоже без текста -->
      <div class="np-tools">
        <button class="icon-btn" id="np-lyrics" type="button" title="${esc(t('lyrics_btn'))}">
          <span class="material-symbols-outlined">lyrics</span>
        </button>
        <button class="icon-btn" id="np-fav" type="button" title="${esc(t('favorites_title'))}">
          <span class="material-symbols-outlined">favorite</span>
        </button>
        <button class="icon-btn" id="np-dl" type="button" title="${esc(t('download'))}">
          <span class="material-symbols-outlined">download</span>
        </button>
        <button class="icon-btn" id="np-queue2" type="button" title="${esc(t('queue'))}">
          <span class="material-symbols-outlined">queue_music</span>
        </button>
      </div>
    </div>`;
  document.body.appendChild(ov);

  ov.querySelector('#np-close').addEventListener('click', closeNowPlaying);
  ov.querySelector('#np-queue').addEventListener('click', () => {
    closeNowPlaying();
    toggleQueue(true);
  });
  ov.querySelector('#np-queue2').addEventListener('click', () => {
    closeNowPlaying();
    toggleQueue(true);
  });
  ov.querySelector('#np-play').addEventListener('click', () => player.toggle());
  ov.querySelector('#np-next').addEventListener('click', () => player.next());
  ov.querySelector('#np-prev').addEventListener('click', () => player.prev());
  ov.querySelector('#np-shuffle').addEventListener('click', () => {
    player.setShuffle();
    ov.querySelector('#np-shuffle').classList.toggle('on', !!player.getState().shuffle);
  });
  ov.querySelector('#np-repeat').addEventListener('click', () => {
    player.cycleRepeat();
    const mode = player.getState().repeat;
    ov.querySelector('#np-repeat').classList.toggle('on', mode !== 'off');
  });
  ov.querySelector('#np-lyrics').addEventListener('click', () => toggleLyrics());
  ov.querySelector('#np-fav').addEventListener('click', () => {
    const tr = player.current();
    if (tr) toggleFav(tr);
  });
  // скачать / убрать из кэша — та же кнопка, что в списке треков
  ov.querySelector('#np-dl').addEventListener('click', (e) => {
    const tr = player.current();
    if (tr) downloadTrack(tr, e.currentTarget);
  });

  const range = ov.querySelector('#np-range');
  range.addEventListener('input', () => {
    const st = player.getState();
    const v = (range.value / 1000) * (st.duration || 0);
    range.style.setProperty('--val', range.value / 10 + '%');
    ov.querySelector('#np-pos').textContent = fmtTime(v);
  });
  range.addEventListener('change', () => {
    const st = player.getState();
    player.seek((range.value / 1000) * (st.duration || 0));
  });

  // свайп вниз за обложку или верхнюю шапку — утянуть окно в мини-плеер.
  // pointer-события ловим один раз (оверлей создаётся единожды),
  // зона захвата — только превью и шапка, остальной контент не тащим.
  let startY = 0;
  let dragDy = 0;
  let dragging = false;
  ov.addEventListener('pointerdown', (e) => {
    if (!npView.open || !e.target.closest('.np-art, .np-head')) return;
    dragging = true;
    startY = e.clientY;
    dragDy = 0;
    ov.classList.add('dragging');
    ov.style.setProperty('--dy', '0px');
    try {
      ov.setPointerCapture(e.pointerId);
    } catch (_) {}
  });
  ov.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    dragDy = Math.max(0, e.clientY - startY);
    ov.style.setProperty('--dy', dragDy + 'px');
  });
  const dragEnd = () => {
    if (!dragging) return;
    dragging = false;
    ov.classList.remove('dragging');
    ov.style.removeProperty('--dy');
    if (dragDy > 90) closeNowPlaying();
  };
  ov.addEventListener('pointerup', dragEnd);
  ov.addEventListener('pointercancel', dragEnd);
}

function openNowPlaying() {
  if (!player.current()) return;
  buildNowPlaying();
  const ov = document.getElementById('now-playing');
  if (!ov) return;
  npView.open = true;
  ov.hidden = false;
  requestAnimationFrame(() => ov.classList.add('open'));
  document.getElementById('shell')?.classList.add('np-open');
  updateNowPlaying();
}

function closeNowPlaying() {
  const ov = document.getElementById('now-playing');
  if (!ov || ov.hidden) return;
  npView.open = false;
  ov.classList.remove('open');
  document.getElementById('shell')?.classList.remove('np-open');
  setTimeout(() => {
    if (!npView.open) {
      ov.hidden = true;
      ov.style.removeProperty('--dy');
    }
  }, 340);
}

/** Синхронизация окна с состоянием плеера (вызывается из updatePlayer). */
function updateNowPlaying() {
  const ov = document.getElementById('now-playing');
  if (!ov || ov.hidden) return;
  const st = player.getState();
  const track = player.current();
  if (!track) return closeNowPlaying();

  const title = ov.querySelector('#np-title');
  const sub = ov.querySelector('#np-sub');
  if (title.textContent !== track.title) title.textContent = track.title;
  const subText = track.album ? `${track.artist} — ${track.album}` : track.artist;
  if (sub.textContent !== subText) sub.textContent = subText;

  const art = ov.querySelector('#np-art');
  if (npView.uid !== track.uid) {
    npView.uid = track.uid;
    art.classList.toggle('has-img', !!track.art);
    art.innerHTML = track.art
      ? `<img src="${esc(track.art)}" alt="" onerror="this.remove()">`
      : `<span class="material-symbols-outlined">music_note</span>`;
    const bg = ov.querySelector('#np-bg');
    bg.style.backgroundImage = track.art ? `url("${track.art}")` : '';
    bg.classList.toggle('on', !!track.art);
  }

  const icon = ov.querySelector('#np-play .material-symbols-outlined');
  if (st.loading) icon.textContent = 'hourglass_top';
  else icon.textContent = st.playing ? 'pause' : 'play_arrow';

  const favOn = isFavored(track);
  ov.querySelector('#np-fav').classList.toggle('on', !!favOn);
  ov.querySelector('#np-shuffle').classList.toggle('on', !!st.shuffle);
  ov.querySelector('#np-repeat').classList.toggle('on', st.repeat !== 'off');
  // залоченная копия: подсвечиваем кнопку скачивания
  offline
    .hasTrack(track.uid)
    .then((has) => ov.querySelector('#np-dl')?.classList.toggle('on', !!has))
    .catch(() => {});

  const range = ov.querySelector('#np-range');
  const pct = st.duration ? Math.min(100, (st.position / st.duration) * 100) : 0;
  if (document.activeElement !== range) {
    range.value = Math.round(pct * 10);
    range.style.setProperty('--val', pct + '%');
  }
  ov.querySelector('#np-pos').textContent = fmtTime(st.position);
  ov.querySelector('#np-dur').textContent = fmtTime(st.duration);
}

async function loadLyricsForCurrent() {  const track = player.current();
  if (!track) {
    lyricsView.uid = null;
    renderLyrics();
    return;
  }
  if (lyricsView.uid === track.uid) return;
  lyricsView.uid = track.uid;
  lyricsView.lines = [];
  lyricsView.plain = '';
  lyricsView.synced = false;
  lyricsView.idx = -1;
  lyricsView.loading = true;
  renderLyrics();

  let res = lyricsCache.get(track.uid);
  if (!res) {
    const key = lyricsCacheKey(track);
    try {
      res = await window.duopi.lyrics({ title: track.title, artist: track.artist });
    } catch {
      res = null;
    }
    if (res && res.found) {
      lyricsCache.set(track.uid, res);
      writeLyricsCache(key, res); // сохраняем — текст будет и без интернета
    } else {
      // нет текста или нет связи — пробуем сохранённую копию
      const saved = readLyricsCache(key);
      res = saved || res || { found: false };
      if (saved) lyricsCache.set(track.uid, saved);
    }
  }
  if (lyricsView.uid !== track.uid) return; // трек уже сменился
  lyricsView.loading = false;
  lyricsView.lines = Array.isArray(res.lines) ? res.lines : [];
  lyricsView.plain = res.plain || '';
  lyricsView.synced = lyricsView.lines.length > 0;
  renderLyrics();
  syncLyrics(true);
}

function renderLyrics() {
  const ov = document.getElementById('lyrics-overlay');
  if (!ov) return;
  const track = player.current();
  const head = ov.querySelector('#lyrics-track');
  const art = ov.querySelector('#lyrics-art');
  const linesEl = ov.querySelector('#lyrics-lines');

  head.textContent = track ? `${track.title} — ${track.artist}` : '';
  if (track && track.art) {
    art.innerHTML = `<img src="${esc(track.art)}" alt="" onerror="this.remove()">`;
  } else {
    art.innerHTML = `<span class="material-symbols-outlined">music_note</span>`;
  }

  if (!track) {
    linesEl.innerHTML = `<div class="lyrics-empty">${esc(t('lyrics_none'))}</div>`;
    return;
  }
  if (lyricsView.uid !== track.uid || lyricsView.loading) {
    linesEl.innerHTML = `<div class="lyrics-empty">${esc(t('lyrics_loading'))}</div>`;
    return;
  }
  if (!lyricsView.lines.length && !lyricsView.plain) {
    linesEl.innerHTML = `<div class="lyrics-empty">${esc(t('lyrics_none'))}</div>`;
    return;
  }

  if (lyricsView.lines.length) {
    linesEl.innerHTML = lyricsView.lines
      .map((l, i) => `<div class="lyrics-line" data-i="${i}" style="--d:${Math.min(i, 16)}">${esc(l.text)}</div>`)
      .join('');
  } else {
    // обычный текст без таймкодов — просто построчно
    linesEl.innerHTML = lyricsView.plain
      .split('\n')
      .map((s) => `<div class="lyrics-line">${esc(s.trim())}</div>`)
      .join('');
  }
  lyricsView.idx = -1;
}

/** Подсветка и автопрокрутка к текущей строке по позиции плеера */
function syncLyrics(force) {
  const ov = document.getElementById('lyrics-overlay');
  if (!ov || ov.hidden || !lyricsView.synced || !lyricsView.lines.length) return;
  const pos = player.getState().position;
  let idx = -1;
  for (let i = 0; i < lyricsView.lines.length; i++) {
    if (lyricsView.lines[i].t <= pos) idx = i;
    else break;
  }
  if (idx === lyricsView.idx && !force) return;
  lyricsView.idx = idx;
  const linesEl = ov.querySelector('#lyrics-lines');
  linesEl.querySelectorAll('.lyrics-line.on').forEach((el) => el.classList.remove('on'));
  if (idx < 0) {
    linesEl.scrollTop = 0;
    return;
  }
  const line = linesEl.querySelector(`.lyrics-line[data-i="${idx}"]`);
  if (!line) return;
  line.classList.add('on');
  linesEl.scrollTo({
    top: line.offsetTop - linesEl.clientHeight / 2 + line.offsetHeight / 2,
    behavior: force ? 'auto' : 'smooth',
  });
}

/** Смена трека при открытом оверлее — перезагружаем текст */
function onTrackChangeLyrics() {
  const ov = document.getElementById('lyrics-overlay');
  if (!ov || ov.hidden || ov.classList.contains('closing')) return;
  lyricsView.uid = null;
  loadLyricsForCurrent();
}

/* Telegram-бот: сообщаем «сейчас играет» при смене трека (если включено) */
let lastNotifyUid = null;
player.on('change', () => {
  const cur = player.current();
  if (!cur || !app.settings?.tgNotify || !app.tg?.connected) return;
  if (cur.uid === lastNotifyUid) return;
  lastNotifyUid = cur.uid;
  window.duopi.tg.sendNow(cur).catch(() => {});
});

/** Лёгкое обновление громкости: только ползунок и иконка (никаких перерисовок обложки) */
export function updateVolume() {
  const host = document.getElementById('player');
  if (!host) return;
  const st = player.getState();
  const mute = host.querySelector('#pl-mute .material-symbols-outlined');
  if (mute) mute.textContent = st.muted || st.volume === 0 ? 'volume_off' : st.volume < 0.5 ? 'volume_down' : 'volume_up';
  const vol = host.querySelector('#pl-vol');
  if (vol && document.activeElement !== vol) {
    vol.value = Math.round(st.volume * 100);
    vol.style.setProperty('--val', Math.round(st.volume * 100) + '%');
  }
}

let dragging = false;
document.addEventListener('mousedown', (e) => {
  if (e.target.id === 'pl-range') dragging = true;
});
document.addEventListener('mouseup', () => {
  dragging = false;
});

let lastArtUid = null; // обложка в баре плеера: перерисовываем только при смене трека

/* Состояние плеера для мини-окна (src/js/mini.js): когда главное окно
   свёрнуто, main.js показывает мини-плеер и пересылает ему эти данные.
   Шлём не чаще раза в полсекунды — это простой IPC на каждый тик. */
let miniPushAt = 0;
function pushMiniState(force) {
  const api = window.duopi.player;
  if (!api?.push) return;
  const now = Date.now();
  // без force держим паузу в полсекунды: смена состояния шлём сразу,
  // иначе после паузы тик встаёт и мини-окно так и не узнаёт о ней
  if (!force && now - miniPushAt < 500) return;
  miniPushAt = now;
  const st = player.getState();
  const cur = player.current();
  api
    .push({
      title: cur?.title || '',
      artist: cur?.artist || '',
      album: cur?.album || '',
      art: cur?.art || '',
      playing: !!st.playing,
      loading: !!st.loading,
      uid: cur?.uid || '',
      // позиция и длительность — для MPRIS (waybar/hyprctl/playerctl)
      position: Number(st.position) || 0,
      duration: Number(st.duration) || 0,
    })
    .catch(() => {});
}

export function updatePlayer() {
  pushMiniState(true);
  const host = document.getElementById('player');
  if (!host || !host.querySelector('#pl-title')) return;
  const st = player.getState();
  const track = player.current();

  // телефон: карточка плеера появляется, как только играет трек
  if (window.duopi.__bridge && track && host.hidden) {
    host.hidden = false;
    document.getElementById('shell').classList.remove('no-player');
  }

  const title = host.querySelector('#pl-title');
  const sub = host.querySelector('#pl-sub');
  const art = host.querySelector('#pl-art');

  if (track) {
    // пишем только при смене текста — иначе сбивается бегущая строка
    const subText = track.album ? `${track.artist} — ${track.album}` : track.artist;
    if (title.textContent !== track.title) {
      title.textContent = track.title;
      title.title = track.title;
    }
    if (sub.textContent !== subText) {
      sub.textContent = subText;
      sub.title = subText;
    }
    // Обложку пересоздаём только при смене трека: иначе каждый updatePlayer
    // перегружает <img> — видно мигание и просадку FPS при drag по громкости.
    if (track.uid !== lastArtUid) {
      lastArtUid = track.uid;
      if (track.art) {
        art.innerHTML = `<img src="${esc(track.art)}" alt="" onerror="this.remove()">`;
        art.classList.add('has-img');
      } else {
        art.innerHTML = `<span class="material-symbols-outlined">music_note</span>`;
        art.classList.remove('has-img');
      }
    }
  } else {
    lastArtUid = null;
  }

  const playIcon = host.querySelector('#pl-play .material-symbols-outlined');
  if (st.loading) playIcon.textContent = 'hourglass_top';
  else playIcon.textContent = st.playing ? 'pause' : 'play_arrow';

  host.querySelector('#pl-eq').classList.toggle('paused', !st.playing);
  host.querySelector('#pl-shuffle').classList.toggle('on', st.shuffle);
  const rep = host.querySelector('#pl-repeat');
  rep.classList.toggle('on', st.repeat !== 'off');
  rep.querySelector('.material-symbols-outlined').textContent =
    st.repeat === 'one' ? 'repeat_one' : st.repeat === 'all' ? 'repeat' : 'repeat';

  const favOn = isFavored(track);
  host.querySelector('#pl-fav').classList.toggle('on', !!favOn);

  const mute = host.querySelector('#pl-mute .material-symbols-outlined');
  mute.textContent = st.muted || st.volume === 0 ? 'volume_off' : st.volume < 0.5 ? 'volume_down' : 'volume_up';

  const vol = host.querySelector('#pl-vol');
  if (document.activeElement !== vol) {
    vol.value = Math.round(st.volume * 100);
    vol.style.setProperty('--val', Math.round(st.volume * 100) + '%');
  }

  host.querySelector('#pl-dur').textContent = fmtTime(st.duration);
  updateProgress();
  updatePlayingMarks();
}

export function updateProgress() {
  pushMiniState(); // мини-плеер при сворачивании живёт от того же тика
  const host = document.getElementById('player');
  if (!host) return;
  const st = player.getState();
  updateNowPlaying(); // окно трека на телефоне живёт от того же тика
  // тонкая полоса прогресса в баре плеера (на телефоне ползунок скрыт)
  const bar = host.querySelector('#pl-progress-bar');
  if (bar) {
    const p = st.duration ? Math.min(100, (st.position / st.duration) * 100) : 0;
    bar.style.width = p + '%';
  }
  const range = host.querySelector('#pl-range');
  if (!range) return;
  const pct = st.duration ? Math.min(100, (st.position / st.duration) * 100) : 0;
  if (!dragging) {
    range.value = Math.round(pct * 10);
    range.style.setProperty('--val', pct + '%');
    host.querySelector('#pl-pos').textContent = fmtTime(st.position);
    host.querySelector('#pl-dur').textContent = fmtTime(st.duration);
  }
}

/**
 * Сердечко в строке списка: пока трек не в избранном — контур, после лайка —
 * залитое яркое. Без этого метка терялась после перерисовки списка.
 */
function updateFavMarks() {
  const set = new Set(app.favorites.map((f) => f.uid));
  const keys = new Set(app.favorites.map((f) => favKey(f)));
  document.querySelectorAll('[data-fav]').forEach((b) => {
    const on = set.has(b.dataset.fav) || (!!b.dataset.favkey && keys.has(b.dataset.favkey));
    b.classList.toggle('on', on);
    const ic = b.querySelector('.material-symbols-outlined');
    const want = on ? 'favorite' : 'favorite_border';
    if (ic && ic.textContent !== want) ic.textContent = want;
  });
}

export function updatePlayingMarks() {
  const cur = player.current();
  const uid = cur?.uid;
  const st = player.getState();
  document.querySelectorAll('.card').forEach((c) => {
    const on = c.dataset.uid === uid;
    c.classList.toggle('playing', on);
    // кнопка на обложке: у текущего трека — пауза (или часики при загрузке), у остальных — стрелка
    const ic = c.querySelector('.card-play .material-symbols-outlined');
    if (ic) {
      const want = on ? (st.loading ? 'hourglass_top' : st.playing ? 'pause' : 'play_arrow') : 'play_arrow';
      if (ic.textContent !== want) ic.textContent = want;
    }
  });
  document.querySelectorAll('.list-item').forEach((c) => {
    const on = c.dataset.uid === uid;
    c.classList.toggle('playing', on);
    // кнопка на обложке списка: у текущего трека — пауза, у остальных — стрелка
    const pb = c.querySelector('.art-play');
    if (pb) {
      const ic = pb.querySelector('.material-symbols-outlined');
      const want = on ? (st.loading ? 'hourglass_top' : st.playing ? 'pause' : 'play_arrow') : 'play_arrow';
      if (ic && ic.textContent !== want) ic.textContent = want;
      const label = want === 'pause' ? t('pause') : t('play');
      if (pb.title !== label) {
        pb.title = label;
        pb.setAttribute('aria-label', label);
      }
    }
  });
}

/* ═══════════════════ очередь ═══════════════════ */

export function toggleQueue(force) {
  const panel = document.getElementById('queue-panel');
  const scrim = document.getElementById('scrim');
  const open = force !== undefined ? force : !panel.classList.contains('open');
  panel.hidden = false;
  panel.classList.toggle('open', open);
  scrim.hidden = false;
  scrim.classList.toggle('open', open);
  if (open) renderQueue();
}

function renderQueue() {
  const body = document.getElementById('queue-body');
  const st = player.getState();
  if (!st.queue.length) {
    body.innerHTML = emptyHTML('queue_music', t('queue_empty'), t('queue_empty_sub'));
    return;
  }
  body.innerHTML = `<div class="list">${st.queue
    .map((x, i) => listItemHTML(x).replace('class="list-item"', `class="list-item ${i === st.index ? 'playing' : ''}"`))
    .join('')}</div>`;

  body.querySelectorAll('.list-item').forEach((row, i) => {
    row.addEventListener('click', (e) => {
      const opener = e.target.closest('[data-open-album], [data-open-artist]');
      if (e.target.closest('button') && !(window.duopi.__bridge && opener)) return;
      player.jumpTo(i);
      updatePlayingMarks();
    });
    row.querySelector('[data-queue]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      player.removeFromQueue(row.dataset.uid);
      renderQueue();
    });
    const qTrack = getTrack(row.dataset.uid);
    row.querySelector('[data-open-artist]')?.addEventListener('click', (e) => {
      if (window.duopi.__bridge) return; // на телефоне — переключение на трек
      e.stopPropagation();
      if (qTrack) {
        toggleQueue(false);
        openArtistPage(qTrack.artist);
      }
    });
    row.querySelector('[data-open-album]')?.addEventListener('click', (e) => {
      if (window.duopi.__bridge) return;
      e.stopPropagation();
      if (qTrack) {
        toggleQueue(false);
        openAlbumPage(qTrack);
      }
    });
  });
  updateFavMarks();
}

/* ─── боковая панель: сворачивание и изменение размера ─── */

// свёрнутая панель, временно раскрытая курсором (настройка sideHover)
let sideHoverOpen = false;

function applySidebar() {
  const shell = document.getElementById('shell');
  const s = app.settings || {};
  const collapsed = s.sidebarCollapsed === true;
  if (sideHoverOpen && !collapsed) sideHoverOpen = false;
  // shown — что панель показывает прямо сейчас: настройку или hover-разворот
  const shown = collapsed && !sideHoverOpen;
  shell?.classList.toggle('collapsed', shown);
  shell?.classList.toggle('hover-open', sideHoverOpen);
  shell?.classList.toggle('side-right', s.sidePos === 'right');
  const w = Number(s.sidebarW);
  if (Number.isFinite(w) && w >= 180 && w <= 440) {
    document.documentElement.style.setProperty('--sidebar-w', Math.round(w) + 'px');
  } else {
    document.documentElement.style.removeProperty('--sidebar-w');
  }
  // блоки панели
  const prof = document.getElementById('side-profile');
  if (prof) prof.toggleAttribute('hidden', s.sideProfile === false || !app.tg?.connected);
  const btn = document.getElementById('side-collapse');
  const ic = btn?.querySelector('.material-symbols-outlined');
  if (ic) ic.textContent = shown ? 'left_panel_open' : 'left_panel_close';
  const lbl = btn?.querySelector('.side-collapse-label');
  if (lbl) lbl.textContent = shown ? t('side_expand') : t('side_collapse');
  if (btn) btn.title = shown ? t('side_expand') : t('side_collapse');
  // ползунок «разворачивать при наведении» имеет смысл только у свёрнутой панели
  document.getElementById('row-sidehover')?.classList.toggle('is-disabled', !collapsed);
}

function wireSidebar() {
  applySidebar();

  document.getElementById('side-collapse')?.addEventListener('click', async () => {
    const shell = document.getElementById('shell');
    const on = !shell.classList.contains('collapsed');
    sideHoverOpen = false;
    // сначала сохраняем (app.settings обновится), потом применяем — иначе откат
    await saveSettings({ sidebarCollapsed: on });
    applySidebar();
  });

  const side = document.querySelector('.sidebar');
  const handle = document.getElementById('side-resize');
  if (!side || !handle) return;

  const shell = document.getElementById('shell');

  // hover-разворот: свёрнутая панель раскрывается под курсором
  // (только если ползунок включён и панель реально свёрнута)
  let hoverTimer = 0;
  let peekExit = 0; // страховочный таймер закрытия панели
  let peekEnd = null; // слушатель конца сужения панели

  // свернуть hover-разворот: панель сужается на месте (transition: width),
  // оставаясь поверх контента, затем возвращается в рельс
  const closePeek = () => {
    if (!sideHoverOpen || peekEnd) return; // уже закрывается
    const shell = document.getElementById('shell');
    if (!shell) {
      sideHoverOpen = false;
      applySidebar();
      return;
    }
    shell.classList.add('peek-out');
    const finish = () => {
      clearTimeout(peekExit);
      side.removeEventListener('transitionend', onPeekEnd);
      peekEnd = null;
      sideHoverOpen = false;
      shell.classList.remove('peek-out');
      applySidebar();
    };
    const onPeekEnd = (e) => {
      // transitionend вспыхивает и от детей — ловим только свою ширину
      if (e.target === side && e.propertyName === 'width') finish();
    };
    peekEnd = onPeekEnd;
    side.addEventListener('transitionend', onPeekEnd);
    // страховка: transition теперь масштабируется регулятором анимаций
    const am =
      parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--anim-mult')) || 1;
    peekExit = setTimeout(finish, Math.round(360 * am));
  };

  side.addEventListener('mouseenter', () => {
    clearTimeout(hoverTimer);
    if (peekEnd) {
      // курсор вернулся во время сужения — закрытие отменяем,
      // панель плавно разворачивается обратно с текущего места
      side.removeEventListener('transitionend', peekEnd);
      peekEnd = null;
      clearTimeout(peekExit);
      document.getElementById('shell')?.classList.remove('peek-out');
    }
    if (document.body.classList.contains('resizing')) return;
    const s = app.settings || {};
    if (s.sidebarCollapsed && s.sideHover !== false && !sideHoverOpen) {
      sideHoverOpen = true;
      applySidebar();
    }
  });
  side.addEventListener('mouseleave', () => {
    if (!sideHoverOpen) return;
    // даём курсору дойти до пунктов меню внутри раскрытой панели
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(closePeek, 160);
  });
  // страховки — панель обязана свернуться, когда курсора нет:
  // 1) курсор ушёл из документа (событие mouseleave можно пропустить)
  document.addEventListener('mouseout', (e) => {
    if (sideHoverOpen && !e.relatedTarget) {
      clearTimeout(hoverTimer);
      closePeek();
    }
  });
  // 2) окно потеряло фокус (переключение приложений, минимизация)
  window.addEventListener('blur', () => {
    clearTimeout(hoverTimer);
    closePeek();
  });
  // 3) события потерялись — проверяем, наведён ли курсор на панель
  setInterval(() => {
    if (sideHoverOpen && !side.matches(':hover')) {
      clearTimeout(hoverTimer);
      closePeek();
    }
  }, 400);

  let dragging = false;
  let startX = 0;
  let startW = 0;
  handle.addEventListener('pointerdown', async (e) => {
    // тянуть можно только «настоящую» развёрнутую панель
    if (sideHoverOpen) {
      sideHoverOpen = false;
      applySidebar();
    }
    // у свёрнутой панели сначала разворачиваем — иначе тянуть нечего
    if (shell?.classList.contains('collapsed')) {
      await saveSettings({ sidebarCollapsed: false });
      applySidebar();
    }
    dragging = true;
    startX = e.clientX;
    startW = side.getBoundingClientRect().width;
    handle.setPointerCapture(e.pointerId);
    document.body.classList.add('resizing');
  });
  handle.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    // панель справа — тянуть нужно влево, чтобы сделать шире
    const dir = app.settings?.sidePos === 'right' ? -1 : 1;
    const w = Math.round(Math.min(440, Math.max(190, startW + dir * (e.clientX - startX))));
    document.documentElement.style.setProperty('--sidebar-w', w + 'px');
  });
  const stop = async () => {
    if (!dragging) return;
    dragging = false;
    document.body.classList.remove('resizing');
    const w = Math.round(side.getBoundingClientRect().width);
    if (w < 190) {
      // слишком узко — считаем свёрнутым, ширину не портим
      await saveSettings({ sidebarCollapsed: true });
      applySidebar();
      document.documentElement.style.removeProperty('--sidebar-w');
    } else {
      await saveSettings({ sidebarW: w, sidebarCollapsed: false });
      applySidebar();
    }
  };
  handle.addEventListener('pointerup', stop);
  handle.addEventListener('pointercancel', stop);
  // двойной клик — вернуть стандартную ширину
  handle.addEventListener('dblclick', async () => {
    document.documentElement.style.removeProperty('--sidebar-w');
    await saveSettings({ sidebarW: 0 });
  });
}

/* ─── бегущая строка: длинный текст едет лентой, а не вылезает ─── */

let mqRaf = 0;
export function refreshMarquees() {
  cancelAnimationFrame(mqRaf);
  mqRaf = requestAnimationFrame(() => {
    const sel = [
      // треки
      '.card-title', '.card-sub', '.list-title', '.list-sub',
      // плеер
      '.pl-title', '#pl-sub',
      // главная: карточка микса, секции, приветствие
      '.mix-text b', '.mix-text div', '.section-title', '.greeting span', '.greeting',
      // импорт
      '.imp-title',
    ].join(', ');
    // история в панели не бежит: снимаем старую ленту, если она осталась от прошлых версий
    document.querySelectorAll('.side-hist-txt b, .side-hist-txt span').forEach((el) => {
      if (!el.classList.contains('has-marquee')) return;
      el.classList.remove('has-marquee');
      if (el.dataset.mqHtml !== undefined) {
        el.innerHTML = el.dataset.mqHtml;
        delete el.dataset.mqHtml;
      }
      el.style.removeProperty('--mq-shift');
      el.style.removeProperty('--mq-dur');
    });
    // на тач-экране бегущая строка только мешает: текст обрезается многоточием
    if (window.duopi.__bridge) return;
    document.querySelectorAll(sel).forEach((el) => {
      if (!el.isConnected) return;
      const wrapped = !!el.firstElementChild?.classList.contains('mq');
      const over = el.scrollWidth - el.clientWidth;
      // мёртвая зона: на границе не сворачиваем обратно — иначе цикл и мигание текста
      if (over > 2 || (wrapped && over > -8)) {
        if (!wrapped) {
          // две одинаковые копии с зазором: лента едет только влево и зацикливается без скачка
          el.dataset.mqHtml = el.innerHTML;
          const h = el.dataset.mqHtml;
          el.innerHTML = `<span class="mq">${h}<i class="mq-gap"></i>${h}<i class="mq-gap"></i></span>`;
        }
        const inner = el.firstElementChild;
        // постоянная скорость ~45 px/с на одну копию
        const dur = Math.max(3.5, inner.scrollWidth / 90);
        el.classList.add('has-marquee');
        const d = dur.toFixed(1) + 's';
        if (el.style.getPropertyValue('--mq-dur') !== d) {
          el.style.setProperty('--mq-dur', d);
        }
      } else {
        el.classList.remove('has-marquee');
        if (wrapped && el.dataset.mqHtml !== undefined) {
          el.innerHTML = el.dataset.mqHtml;
          delete el.dataset.mqHtml;
        }
      }
    });
  });
}

/* ═══════════════════ инициализация ═══════════════════ */

export function initApp() {
  applyTheme(app.settings.theme, app.settings.accent);
  applyLang(app.settings.lang);
  applyVisuals(app.settings); // прозрачность и анимации
  renderNav();
  renderSidebar();
  renderSideHistory();
  // локальный кэш оффлайн: индекс обложек + обновление истории в панели
  offline.loadArtIndex();
  window.addEventListener('duopi:history', (e) => {
    app.history = e.detail || [];
    renderSideHistory();
    // открытая вкладка «История» — перерисовываем на лету
    if (app.view === 'history') renderHistory();
  });
  // картинки и иконки приложения нельзя перетаскивать
  document.addEventListener('dragstart', (e) => {
    const el = e.target;
    if (el && (el.tagName === 'IMG' || el.closest?.('.card-art, .list-art, .brand-icon, .artist-pic, .imp-cover'))) {
      e.preventDefault();
      return false;
    }
  });

  // тексты меняются часто (плеер, рендеры) — пересчитываем ленту по факту
  let mqTimer = 0;
  const mo = new MutationObserver(() => {
    clearTimeout(mqTimer);
    mqTimer = setTimeout(refreshMarquees, 120);
  });
  mo.observe(document.body, { childList: true, subtree: true, characterData: true });
  buildPlayer();
  player.init({ volume: app.settings.volume });
  // зима: снежинки поверх интерфейса (включая плеер) + лёд на паузе
  spawnSnow(document.body, window.duopi.__bridge ? 14 : 26);
  wireFrost(player);
  // открытие аудиофайла через ассоциацию в системе (двойной клик по треку)
  window.duopi.onOpenFile?.(playOpenedFile);
  (window.duopi.takeOpenFile?.() || Promise.resolve(null))
    .then((rec) => rec && playOpenedFile(rec))
    .catch(() => {});
  loadProfile(); // профиль Telegram: имя, аватарка, лайки

  document.getElementById('btn-settings').addEventListener('click', () => navigate('settings'));
  // на телефоне поиск живёт в шапке (вкладки внизу его нет)
  document.getElementById('btn-search')?.addEventListener('click', () => {
    app.searchBack = ['home', 'favorites', 'settings'].includes(app.view) ? app.view : 'home';
    navigate('search');
    setTimeout(() => document.getElementById('qm')?.focus(), 120);
  });
  // клики по треку в баре: название → альбом, артист → его карточка
  // на телефоне тап по плееру открывает полноэкранное окно трека
  document.getElementById('pl-title')?.addEventListener('click', () => {
    if (window.duopi.__bridge) return openNowPlaying();
    const track = player.current();
    if (track) openAlbumPage(track);
  });
  document.getElementById('pl-sub')?.addEventListener('click', () => {
    if (window.duopi.__bridge) return openNowPlaying();
    const track = player.current();
    if (track && track.artist) openArtistPage(track.artist);
  });

  // тап по свободной области бара (не по кнопкам) → окно трека
  if (window.duopi.__bridge) {
    document.getElementById('player')?.addEventListener('click', (e) => {
      if (e.target.closest('.pl-controls, .pl-right, .pl-seek')) return;
      openNowPlaying();
    });
  }

  document.getElementById('queue-close').addEventListener('click', () => toggleQueue(false));
  // кнопки листания очереди вместо ползунка/скроллбара
  const qb = document.getElementById('queue-body');
  const page = () => Math.max(160, (qb?.clientHeight || 320) * 0.8);
  document.getElementById('queue-up')?.addEventListener('click', () =>
    qb?.scrollBy({ top: -page(), behavior: 'smooth' })
  );
  document.getElementById('queue-down')?.addEventListener('click', () =>
    qb?.scrollBy({ top: page(), behavior: 'smooth' })
  );
  document.getElementById('scrim').addEventListener('click', () => {
    toggleQueue(false);
  });

  document.getElementById('side-profile')?.addEventListener('click', () => setSettingsTab('profile'));
  renderProfile();
  wireSidebar();

  const q = document.getElementById('q');
  const clear = document.getElementById('q-clear');
  q.placeholder = t('search_placeholder');
  q.addEventListener('input', () => {
    clear.hidden = !q.value;
  });
  q.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') runSearch(q.value);
    if (e.key === 'Escape') q.blur();
  });
  clear.addEventListener('click', () => {
    q.value = '';
    clear.hidden = true;
    q.focus();
  });

  // открываем тот экран, где пользователь остался в прошлый раз
  app.view = ['search', 'favorites', 'settings', 'history', 'local'].includes(app.settings.lastView)
    ? app.settings.lastView
    : 'home';
  app.settingsTab = app.settings.settingsTab || 'profile';
  navigate(app.view);

  // события бота — уже подключены в boot(), здесь только навигация
}

/* ═════════════ события бота ═════════════
   Подключаем сразу в boot(), чтобы событие входа доходило ещё на онбординге. */
export function wireBotEvents() {
  window.duopi.tg.onEvent((evt) => {
    if (evt.type === 'login') {
      app.tg = {
        connected: true,
        code: null,
        username: evt.username || '',
        firstName: evt.firstName || '',
        botName: evt.botName || '',
        chatId: evt.chatId || null,
        photo: evt.photo || null,
      };
      notifyLogin(evt);
      toast(t('tg_logged_in') + ' @' + (evt.username || evt.botName || ''), 'send');
      renderProfile();
      syncLikesFromBot(); // лайки, сохранённые на аккаунте Telegram
      if (app.view === 'settings') renderSettings();
      return;
    }
    // остальные команды имеют смысл только после входа, в рабочем интерфейсе
    if (document.getElementById('shell')?.hidden) return;
    // удалённое управление может быть выключено в настройках
    if (app.settings?.tgRemote === false) return;

    if (evt.type === 'query' && evt.text) {
      runSearch(evt.text);
      window.duopi.tg.reply('⌕ ' + t('search_title') + ': ' + evt.text);
    } else if (evt.type === 'control') {
      const map = { pause: () => player.pause(), resume: () => player.play(), stop: () => player.pause(), next: () => player.next(), prev: () => player.prev() };
      (map[evt.action] || (() => {}))();
      updatePlayer();
    } else if (evt.type === 'volume') {
      player.setVolume(evt.value / 100);
    } else if (evt.type === 'request-now') {
      const track = player.current();
      if (track) window.duopi.tg.sendNow(track);
      else window.duopi.tg.reply('Сейчас ничего не играет');
    } else if (evt.type === 'volume-delta') {
      player.setVolume(player.getState().volume + (evt.delta || 0) / 100);
      updatePlayer();
    } else if (evt.type === 'like-toggle') {
      // ♥ из бота — ставим/снимаем лайк с текущего трека
      const cur = player.current();
      if (!cur) {
        window.duopi.tg.reply('Сейчас ничего не играет — включите трек и повторите ♥');
      } else {
        toggleFav(cur).then(() => {
          const on = isFavored(cur);
          window.duopi.tg.reply(on ? `♥ В избранном: <b>${esc(cur.title)}</b>` : `♡ Убрано: <b>${esc(cur.title)}</b>`);
        });
      }
    } else if (evt.type === 'play-fav') {
      // ▶ включить любимый трек прямо из списка в боте
      const list = app.favorites || [];
      const track = list.find((f) => f.uid === evt.uid);
      if (track) {
        player.playTrack(track, list);
        updatePlayingMarks();
      } else {
        window.duopi.tg.reply('Трек не найден в избранном — список устарел, откройте «♥ Любимые» заново');
      }
    } else if (evt.type === 'unfav') {
      // ✗ убрать из избранного по кнопке в боте (только если трек там есть)
      const f = (app.favorites || []).find((x) => x.uid === evt.uid);
      if (f) toggleFav(f);
    } else if (evt.type === 'open-settings') {
      // пункт меню приложения «Настройки…»
      navigate('settings');
    }
  });
}

/* Профиль в боковой панели: имя и аватарка из Telegram */
export function renderProfile() {  const box = document.getElementById('side-profile');
  if (!box) return;
  const tg = app.tg || {};
  const name = tg.firstName || tg.username || '';
  if (!tg.connected || !name || app.settings?.sideProfile === false) {
    box.hidden = !tg.connected || app.settings?.sideProfile === false;
    if (tg.connected && !name) document.getElementById('side-username').textContent = 'duopi';
    return;
  }
  box.hidden = false;
  document.getElementById('side-username').innerHTML = esc(name) + (hasCrown(tg) ? ' ' + CROWN : '');
  const av = document.getElementById('side-avatar');
  const img = tg.photo;
  if (img) {
    if (av.dataset.src !== img) {
      av.dataset.src = img;
      av.innerHTML = `<img src="${img}" alt="">`;
    }
  } else if (!av.querySelector('img')) {
    av.innerHTML = `<span class="initials">${esc((name[0] || 'd').toUpperCase())}</span>`;
  }
}

/* Загрузка профиля при старте: вошли раньше — имя, аватарка и лайки на месте */
async function loadProfile() {
  const tgs = app.settings?.tg || {};
  if (!tgs.chatId) return;
  app.tg = {
    connected: true,
    code: null,
    username: tgs.username || '',
    firstName: tgs.firstName || '',
    botName: tgs.botName || '',
    chatId: tgs.chatId,
    photo: null,
  };
  renderProfile();
  syncLikesFromBot();
  try {
    const photo = await window.duopi.tg.profilePhoto?.();
    if (photo && app.tg) {
      app.tg.photo = photo;
      renderProfile();
      if (app.view === 'settings') renderSettings();
    }
  } catch (e) {
    console.warn('[profile] photo failed', e);
  }
}

/* Прозрачность окна и анимации интерфейса */
export function applyVisuals(s) {
  setSettings(s);
  const root = document.documentElement;
  // регулятор скорости анимаций: 0.25 — самые медленные и плавные,
  // 1 — анимации отключены совсем. Отдельный тумблер «Анимации» убран.
  const raw = Number(s.animSpeed);
  const speed = Number.isFinite(raw) ? Math.min(1, Math.max(0.25, raw)) : 0.55;
  const mult = Math.pow((1 - speed) / 0.75, 2) * 2.2 + 0.1;
  root.style.setProperty('--anim-mult', String(Math.round(mult * 100) / 100));
  root.classList.toggle('reduce-motion', speed >= 1);
  root.classList.toggle('compact', s.compact === true);
  // «Только иконки»: подписи с кнопок сняты, остались одни иконки
  root.classList.toggle('icon-only', s.iconOnly === true);
  window.duopi.window.opacity?.(1); // прозрачность убрана — окно всегда непрозрачное
}

export { onLogin };
