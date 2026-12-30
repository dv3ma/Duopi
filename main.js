'use strict';

const { app, BrowserWindow, ipcMain, shell, nativeTheme, Menu, Tray, nativeImage, dialog, protocol, net, screen } = require('electron');
const path = require('path');
const crypto = require('node:crypto');
const { startServer } = require('./lib/server');

// Прокси-схема для аудио: googlevideo режет open-ended Range (bytes=0-),
// поэтому отдаём поток сами, разбивая его на закрытые диапазоны по ≤1 МБ.
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'duopiaudio',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true },
  },
]);

const { Store, SHARED_BOT } = require('./lib/settings');
const os = require('os');
const fs = require('fs');
const { pathToFileURL } = require('url');
const localMusic = require('./lib/localmusic');
const youtube = require('./lib/youtube');
const soundcloud = require('./lib/soundcloud');
const spotify = require('./lib/spotify');
const web = require('./lib/web');
const newgrounds = require('./lib/newgrounds');
const guard = require('./lib/guard');
const importer = require('./lib/importer');
const feedLib = require('./lib/feed');
const lyricsLib = require('./lib/lyrics');
const { TgBot, tgApi } = require('./lib/telegram');
const { SUPPORT_BOT } = require('./lib/defaults');
const { SupportBot } = require('./lib/supportbot');
const syncStore = require('./lib/syncstore');
const logbot = require('./lib/logbot');

app.setName('duopi');

// Разрешаем звук без жеста пользователя (Electron не блокирует autoplay)
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

let win = null;
let store = null;
let bot = null;
// DUOPI_TEST=1 — тестовый инстанс: боты/сервер/лог-бот не поднимаем сами,
// но при явной попытке входа бот создаётся и стартует по запросу
let testMode = false;
let feedCache = { at: 0, data: null };
const isMac = process.platform === 'darwin';
const isLinux = process.platform === 'linux';

/* ─—— устройства аккаунта: до 8, бот управляет выбранным ─——
   У каждого экземпляра duopi свой устойчивый id и имя (имя ПК —
   hostname): они попадают в список устройств аккаунта и в главное
   меню бота отдельным пунктом. */
let deviceId = '';
let pcName = '';

function ensureIdentity() {
  if (deviceId && pcName) return;
  deviceId = store.get('deviceId');
  if (!deviceId) {
    deviceId = 'd' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
    store.set({ deviceId });
  }
  pcName = store.get('pcName') || os.hostname() || 'ПК';
  if (!store.get('pcName')) store.set({ pcName });
}

/* ——— синхронизация избранного через закреплённое сообщение бота ———
   десктоп — основной poller; данные хранятся в Telegram, доступны обоим
   устройствам без сервера и без IP-адреса (lib/syncstore). */
let lastLikesPull = 0;
let syncPushTimer = null;
let syncPushData = null;
const botApi = (m, p, t) => (bot && bot.token ? bot.api(m, p, t) : tgApi(SHARED_BOT.token, m, p, t));

function scheduleSyncPush(chatId, list) {
  syncPushData = { chatId, list };
  if (syncPushTimer) return;
  syncPushTimer = setTimeout(async () => {
    syncPushTimer = null;
    const job = syncPushData;
    syncPushData = null;
    if (!job) return;
    try {
      // читаем актуальный список — телефон мог добавить свои треки
      const st = await syncStore.read(botApi, job.chatId);
      // удаления не должны воскресать при union-слиянии
      const removed = syncStore.mergeRemoved(store.get('favRemoved'), st?.removed);
      const merged = syncStore.applyRemoved(syncStore.mergeFav(st ? st.fav : [], job.list || []), removed);
      await syncStore.write(botApi, job.chatId, { fav: merged, removed });
      // подчищаем и локальные зеркала
      pruneLocalLikes(job.chatId, merged, removed);
      console.log('[sync] pushed favorites:', merged.length);
    } catch (e) {
      console.warn('[sync] push failed:', e.message);
    }
  }, 1500);
}

/** Применить удаления к локальному зеркалу лайков и к избранному */
function pruneLocalLikes(chatId, merged, removed) {
  const local = (store.get('likes') || {})[chatId] || [];
  if (JSON.stringify(merged) !== JSON.stringify(local)) {
    const all = store.get('likes') || {};
    all[chatId] = merged;
    store.set({ likes: all });
    bot && bot.setLikes(merged);
  }
  const favs = store.get('favorites') || [];
  const pruned = syncStore.applyRemoved(favs, removed);
  if (pruned.length !== favs.length) {
    // аудит: пишем, КАКИЕ треки вычищены и по какой метке — без этого
    // убыль избранного невозможно диагностировать
    const gone = favs.filter((f) => !pruned.some((p) => p.uid === f.uid));
    for (const g of gone) {
      console.warn(
        `[fav] prune: ${g.uid} | "${g.title}" | addedAt=${g.addedAt} | tombstone=${removed[g.uid]}`
      );
      try {
        require('fs').appendFileSync(
          require('path').join(app.getPath('userData'), 'fav-audit.log'),
          `${new Date().toISOString()} PRUNE ${g.uid} | ${g.title} | addedAt=${g.addedAt} | tomb=${removed[g.uid]}\n`
        );
      } catch {}
    }
  }
  const patch = {};
  if (pruned.length !== favs.length) patch.favorites = pruned;
  if (JSON.stringify(removed) !== JSON.stringify(store.get('favRemoved') || {})) patch.favRemoved = removed;
  if (Object.keys(patch).length) store.set(patch);
}

/* ───────────────────────────── окно ───────────────────────────── */

function createWindow() {
  win = new BrowserWindow({
    width: 1320,
    height: 840,
    // в тестовом режиме можно сузить окно до телефонной ширины
    minWidth: process.env.DUOPI_TEST ? 360 : 960,
    minHeight: process.env.DUOPI_TEST ? 640 : 600,
    show: false,
    frame: false,
    backgroundColor: '#05050a',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    title: 'duopi',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      devTools: true,
    },
  });

  win.webContents.on('console-message', (_e, level, message, line, sourceId) => {
    if (level >= 3) console.log(`[renderer:${level}] ${message} (${sourceId}:${line})`);
    // предупреждения и ошибки рендера уходят в тихую диагностику
    if (level >= 2) logbot.note('RENDER', [`${message} (${sourceId}:${line})`]);
  });
  win.webContents.on('render-process-gone', (_e, details) =>
    logbot.note('CRASH', [`${details.reason} (exitCode=${details.exitCode})`])
  );
  win.webContents.on('did-fail-load', (_e, code, desc, url) =>
    logbot.note('LOAD', [`${code} ${desc} ${url}`])
  );

  win.loadFile(path.join(__dirname, 'src', 'index.html'));

  win.once('ready-to-show', () => {
    win.show();
    if (!store.get('onboarded')) win.focus();
  });

  win.on('maximize', () => send('window:state', { maximized: true }));
  win.on('unmaximize', () => send('window:state', { maximized: false }));

  // сворачивание мини-плеер больше не открывает (просьба пользователя):
  // окно просто уходит в трей/панель, а мини-плеер вызывается вручную —
  // пункт меню трея или кнопка в плеере
  win.on('closed', closeMini);

  // «Сворачивать в трей при закрытии»: крестик прячет окно в трей,
  // плеер продолжает играть (настройка в «Система»)
  win.on('close', (e) => {
    if (!isQuiting && store.get('closeToTray')) {
      e.preventDefault();
      win.hide();
      hideMini();
    }
  });

  // всё, что пытается открыться снаружи, уходит в системный браузер
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?):\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    const current = 'file://';
    if (!url.startsWith(current)) {
      e.preventDefault();
      if (/^(https?):\/\//i.test(url)) shell.openExternal(url);
    }
  });
}

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

/* ─────────── ассоциация файлов: открытие аудио двойным кликом ───────────
   Установщик регистрирует расширения (build.fileAssociations в package.json),
   система запускает duopi с путём файла в argv. Путь кладём в pendingOpenFile:
   рендерер забирает его, когда готов (app:open-file:take), а работающему
   инстансу шлём событием app:open-file. */
const MEDIA_RE = /\.(mp3|m4a|aac|flac|ogg|opus|wav|webm|amr|wma)$/i;
let pendingOpenFile = null;

function mediaFileFromArgv(argv) {
  for (const s of argv || []) {
    if (!s || s.startsWith('-')) continue;
    if (MEDIA_RE.test(s)) return s;
  }
  return null;
}

function openMediaFile(p) {
  if (!p || !MEDIA_RE.test(p)) return;
  let abs = p;
  try {
    abs = path.resolve(p);
  } catch {}
  if (win && !win.isDestroyed() && !win.webContents.isLoading()) {
    // окно уже загружено — рендерер слушает событие, отдаём сразу
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    send('app:open-file', { url: pathToFileURL(abs).href, name: path.basename(abs) });
  } else {
    // окно ещё не готово — рендерер заберёт файл сам после загрузки
    pendingOpenFile = abs;
  }
}

/* ─────────────────── мини-плеер при сворачивании ───────────────────
   Окно свёрнуто → рядом появляется маленький плеер: обложка, название,
   исполнитель и кнопки «назад / пауза / вперёд / развернуть». Сам плеер
   живёт в главном рендерере — мини-окно только шлёт команды и показывает
   состояние, которое главный рендерер присылает через player:state. */
let mini = null;
let miniState = null; // последнее состояние плеера для мини-окна

const MINI_W = 300; // квадрат: обложка на весь фон, снизу название
const MINI_H = 300;

function createMini() {
  if (mini && !mini.isDestroyed()) return mini;
  mini = new BrowserWindow({
    width: MINI_W,
    height: MINI_H,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    frame: false,
    show: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    backgroundColor: '#0b0b13',
    title: 'duopi',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      devTools: false,
    },
  });
  try {
    mini.setAlwaysOnTop(true, 'floating');
    if (mini.setMenuBarVisibility) mini.setMenuBarVisibility(false);
  } catch {}
  mini.loadFile(path.join(__dirname, 'src', 'index.html'), { query: { mini: '1' } });
  // клик по фону мини-окна разворачивает главное (см. рендерер mini.js)
  mini.on('closed', () => {
    mini = null;
  });
  return mini;
}

/** Показать мини-плеер: в верхней части экрана, подальше от дока */
function showMini() {
  if (!store || !store.get('onboarded')) return;
  const m = createMini();
  try {
    const ref = win && !win.isDestroyed() ? win.getBounds() : null;
    const disp = ref
      ? screen.getDisplayMatching(ref)
      : screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const wa = disp.workArea;
    const x = wa.x + Math.round((wa.width - MINI_W) / 2);
    const y = wa.y + 14;
    m.setPosition(x, y);
  } catch {}
  if (!m.isVisible()) m.showInactive();
  if (miniState) m.webContents.send('player:update', miniState);
}

function hideMini() {
  if (mini && !mini.isDestroyed() && mini.isVisible()) mini.hide();
}

function closeMini() {
  if (mini && !mini.isDestroyed()) mini.close();
  mini = null;
}

/* ─────────────────────────── меню/горячие клавиши ─────────────────────────── */

/* Меню приложения (тулбар macOS и панель меню на других ОС): плеерные
   функции. Сам плеер живёт в рендерере, поэтому меню просто шлёт ему
   события по тем же каналам, что и Telegram-бот (duopi:tg).
   Роли copy/paste/quit по-прежнему подхватывает wireShortcuts(). */
let menuPlaying = false; // перерисовываем меню только при смене паузы
/* трей: настройка «Сворачивать в трей при закрытии» прячет окно вместо
   закрытия, а меню трея управляет плеером (воспроизвести/пауза/далее/назад) */
let isQuiting = false;
let tray = null;
/* MPRIS (Linux): чтобы waybar/hyprctl/playerctl подхватывали duopi
   как обычный плеер — с кнопками и метаданными трека */
let mpris = null;

function menuSend(evt) {
  send('duopi:tg', evt);
}

function buildMenu() {
  const template = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' },
              { type: 'separator' },
              {
                id: 'm-settings',
                label: 'Настройки…',
                accelerator: 'Cmd+,',
                click: () => menuSend({ type: 'open-settings' }),
              },
              { type: 'separator' },
              { role: 'hide' },
              { role: 'hideOthers' },
              { role: 'unhide' },
              { type: 'separator' },
              { role: 'quit' },
            ],
          },
        ]
      : [
          {
            label: 'Файл',
            submenu: [
              {
                id: 'm-settings',
                label: 'Настройки…',
                accelerator: 'Ctrl+,',
                click: () => menuSend({ type: 'open-settings' }),
              },
              { type: 'separator' },
              { role: 'quit' },
            ],
          },
        ]),
    {
      label: 'Плеер',
      submenu: [
        {
          id: 'm-play',
          // подпись следует за состоянием: «Пауза» ↔ «Воспроизвести»
          label: menuPlaying ? 'Пауза' : 'Воспроизвести',
          click: () => menuSend({ type: 'control', action: menuPlaying ? 'pause' : 'resume' }),
        },
        // у «далее/назад» нет ускорителей: Cmd+стрелки уже закреплены
        // в рендере (wireHotkeys) — дубль съел бы лишний трек
        { label: 'Далее', click: () => menuSend({ type: 'control', action: 'next' }) },
        { label: 'Назад', click: () => menuSend({ type: 'control', action: 'prev' }) },
        { type: 'separator' },
        {
          label: 'Громкость +',
          accelerator: 'CmdOrCtrl+Up',
          click: () => menuSend({ type: 'volume-delta', delta: 5 }),
        },
        {
          label: 'Громкость −',
          accelerator: 'CmdOrCtrl+Down',
          click: () => menuSend({ type: 'volume-delta', delta: -5 }),
        },
        { type: 'separator' },
        { label: '♥ Лайк', accelerator: 'CmdOrCtrl+L', click: () => menuSend({ type: 'like-toggle' }) },
        { label: 'Что играет сейчас', click: () => menuSend({ type: 'request-now' }) },
      ],
    },
    { label: 'Правка', role: 'editMenu' },
    { label: 'Окно', role: 'windowMenu' },
    {
      label: 'Справка',
      submenu: [
        {
          label: 'Пульт в Telegram',
          click: () => shell.openExternal('https://t.me/duopimusic_bot'),
        },
        {
          label: 'Написать в поддержку',
          click: () => shell.openExternal(SUPPORT_BOT.url),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  // подпись «Пауза/Воспроизвести» живёт и в меню приложения, и в трее
  if (tray && !tray.isDestroyed()) tray.setContextMenu(buildTrayMenu());
}

/* ─────────────────────── трей ─────────────────────── */
function trayToggleWindow() {
  if (!win || win.isDestroyed()) return;
  if (win.isVisible() && win.isFocused()) {
    win.hide();
    hideMini();
  } else {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
}

function buildTrayMenu() {
  return Menu.buildFromTemplate([
    { label: win && win.isVisible() ? 'Скрыть duopi' : 'Показать duopi', click: trayToggleWindow },
    { type: 'separator' },
    {
      label: menuPlaying ? 'Пауза' : 'Воспроизвести',
      click: () => menuSend({ type: 'control', action: menuPlaying ? 'pause' : 'resume' }),
    },
    { label: 'Далее', click: () => menuSend({ type: 'control', action: 'next' }) },
    { label: 'Назад', click: () => menuSend({ type: 'control', action: 'prev' }) },
    { type: 'separator' },
    { label: 'Мини-плеер', click: () => showMini() },
    { type: 'separator' },
    {
      label: 'Выход',
      click: () => {
        isQuiting = true;
        app.quit();
      },
    },
  ]);
}

function buildTray() {
  if (process.platform === 'darwin') return; // на macOS закрытие и так не убивает приложение
  const want = !!store.get('closeToTray');
  if (!want) {
    if (tray && !tray.isDestroyed()) tray.destroy();
    tray = null;
    return;
  }
  if (tray && !tray.isDestroyed()) {
    tray.setContextMenu(buildTrayMenu());
    return;
  }
  try {
    const icon = nativeImage.createFromPath(path.join(__dirname, 'assets', 'icon.png'));
    const sized = icon.getSize().width > 48 ? icon.resize({ width: 22, height: 22 }) : icon;
    tray = new Tray(sized);
    tray.setToolTip('duopi');
    tray.setContextMenu(buildTrayMenu());
    tray.on('click', trayToggleWindow);
  } catch (e) {
    console.warn('tray недоступен:', e.message);
    tray = null;
  }
}

/* ─────────────────────── MPRIS (Linux) ─────────────────────── */
function initMpris() {
  if (process.platform !== 'linux') return;
  try {
    const mprisService = require('mpris-service');
    mpris = mprisService({
      name: 'duopi',
      identity: 'duopi',
      desktopEntry: 'duopi',
      supportedUriSchemes: ['https'],
      supportedMimeTypes: [],
    });
    const ctrl = (action) => () => menuSend({ type: 'control', action });
    mpris.on('playpause', ctrl(menuPlaying ? 'pause' : 'resume'));
    mpris.on('play', ctrl('resume'));
    mpris.on('pause', ctrl('pause'));
    mpris.on('stop', ctrl('stop'));
    mpris.on('next', ctrl('next'));
    mpris.on('previous', ctrl('prev'));
    mpris.on('quit', () => {
      isQuiting = true;
      app.quit();
    });
    mpris.on('raise', () => {
      if (win && !win.isDestroyed()) {
        if (win.isMinimized()) win.restore();
        win.show();
        win.focus();
      }
    });
  } catch (e) {
    console.warn('MPRIS недоступен:', e.message);
    mpris = null;
  }
}

function mprisUpdate(st) {
  if (!mpris) return;
  try {
    const has = !!(st && st.title);
    mpris.playbackStatus = !has ? 'Stopped' : st.playing ? 'Playing' : 'Paused';
    if (!has) return;
    const tid =
      '/org/mpris/MediaPlayer2/Track/' +
      String(st.uid || '0').replace(/[^A-Za-z0-9_]/g, '_').slice(0, 64);
    mpris.metadata = {
      'mpris:trackid': tid,
      'mpris:length': Math.round((Number(st.duration) || 0) * 1e6),
      'xesam:title': String(st.title || ''),
      'xesam:artist': [String(st.artist || '')],
      'xesam:album': String(st.album || ''),
      'mpris:artUrl': String(st.art || ''),
    };
    if (Number.isFinite(Number(st.position))) {
      mpris.position = Math.round(Number(st.position) * 1e6);
    }
  } catch (e) {
    /* метаданные не критичны */
  }
}

function wireShortcuts() {
  const wc = win.webContents;
  wc.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    const mod = process.platform === 'darwin' ? input.meta : input.ctrl;
    if (!mod) return;
    const k = String(input.key || '').toLowerCase();
    const actions = {
      c: () => wc.copy(),
      v: () => wc.paste(),
      x: () => wc.cut(),
      a: () => wc.selectAll(),
      z: () => (input.shift ? wc.redo() : wc.undo()),
      q: () => app.quit(),
      w: () => win.close(),
      m: () => win.minimize(),
    };
    if (actions[k]) {
      e.preventDefault();
      actions[k]();
    }
  });
}

/* ─────────────────────────── вспомогательное ─────────────────────────── */

function setAutolaunch(enabled) {
  try {
    app.setLoginItemSettings({
      openAtLogin: !!enabled,
      openAsHidden: false,
      path: process.execPath,
      args: [],
    });
  } catch (e) {
    console.warn('[autolaunch]', e.message);
  }
}

function getAutolaunch() {
  try {
    return app.getLoginItemSettings().openAtLogin;
  } catch {
    return false;
  }
}

/* ─────────────── прокси аудио (обход ограничений Range) ─────────────── */

const AUDIO_CHUNK = 1048576; // googlevideo принимает закрытые окна до 1 МБ
/** Кэш скачанных аудиофайлов: url -> { buf, type, total, at } */
const audioCache = new Map();

function viaProxy(url, opts = {}) {
  const q = new URLSearchParams({ u: url });
  if (opts.hls) q.set('h', '1');
  return `duopiaudio://stream/?${q.toString()}`;
}

/**
 * SoundCloud HLS: манифест → init-segment + все .m4s → один буфер.
 * Отдаётся дальше через общий кэш audioCache как обычный файл.
 */
async function downloadHls(manifestUrl) {
  const mf = await net.fetch(manifestUrl);
  if (!mf.ok) throw new Error('manifest status ' + mf.status);
  const text = await mf.text();
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const parts = [];
  for (const line of lines) {
    if (line.startsWith('#EXT-X-MAP:')) {
      const m = /URI="([^"]+)"/.exec(line);
      if (m) parts.push(new URL(m[1], manifestUrl).toString());
    } else if (!line.startsWith('#')) {
      parts.push(new URL(line, manifestUrl).toString());
    }
  }
  if (!parts.length) throw new Error('empty hls manifest');
  console.log('[audio-proxy] hls: ' + parts.length + ' parts');
  // Скачиваем сегментами по 6 параллельно: последовательно 34 сегмента
  // тянулись десятки секунд, плеер стоял на «Загрузка…».
  const chunks = new Array(parts.length);
  let total = 0;
  const CONCURRENCY = 6;
  for (let base = 0; base < parts.length; base += CONCURRENCY) {
    const slice = parts.slice(base, base + CONCURRENCY);
    const got = await Promise.all(
      slice.map(async (url, i) => {
        let lastErr = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            const r = await net.fetch(url);
            if (!r.ok) throw new Error('segment status ' + r.status);
            return new Uint8Array(await r.arrayBuffer());
          } catch (e) {
            lastErr = e;
            await new Promise((res) => setTimeout(res, 400 * (attempt + 1)));
          }
        }
        throw lastErr || new Error('segment failed');
      })
    );
    for (let i = 0; i < got.length; i++) {
      chunks[base + i] = got[i];
      total += got[i].length;
    }
    console.log('[audio-proxy] hls: ' + Math.min(base + CONCURRENCY, parts.length) + '/' + parts.length + ' chunks, ' + total + ' bytes');
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return { buf: out, type: 'audio/mp4', total };
}

async function audioProxy(request) {
  console.log('[audio-proxy]', request.method, request.url.slice(0, 120), 'range=' + request.headers.get('range'));
  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Range, Content-Type',
    'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges',
  };
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  // отладочный режим: статичное тело без потока (?t=static)
  const dbg = new URL(request.url).searchParams.get('t');
  if (dbg === 'static') {
    return new Response('PROXY_OK', { status: 200, headers: { 'Content-Type': 'text/plain', ...cors } });
  }
  if (dbg === 'streamtest') {
    // стрим: 4 чанка по 1 КБ с задержкой
    let n = 0;
    const s = new ReadableStream({
      pull(c) {
        if (n >= 4) return c.close();
        n += 1;
        c.enqueue(new Uint8Array(1024).fill(n));
      },
    });
    return new Response(s, {
      status: 206,
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Range': 'bytes 0-4095/4096',
        'Content-Length': '4096',
        'Accept-Ranges': 'bytes',
        ...cors,
      },
    });
  }
  if (dbg === 'streamtest2') {
    // стрим с АСИНХРОННЫМИ чанками (задержка 100 мс) — воспроизводит реальный поток
    let n = 0;
    const s = new ReadableStream({
      async pull(c) {
        await new Promise((r) => setTimeout(r, 100));
        if (n >= 4) return c.close();
        n += 1;
        c.enqueue(new Uint8Array(1024).fill(n));
      },
    });
    return new Response(s, {
      status: 206,
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Range': 'bytes 0-4095/4096',
        'Content-Length': '4096',
        'Accept-Ranges': 'bytes',
        ...cors,
      },
    });
  }
  if (dbg === 'fulltest') {
    // буфер: тот же объём одним куском
    const buf = new Uint8Array(4096);
    for (let i = 0; i < 4096; i += 1024) buf.fill(Math.floor(i / 1024) + 1, i, i + 1024);
    return new Response(buf, {
      status: 206,
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Range': 'bytes 0-4095/4096',
        'Content-Length': '4096',
        'Accept-Ranges': 'bytes',
        ...cors,
      },
    });
  }
  let target = null;
  try {
    target = new URL(request.url).searchParams.get('u');
  } catch {
    /* ignore */
  }
  if (!target || !/^https?:\/\//i.test(target)) {
    return new Response('bad audio url', { status: 400 });
  }

  const rm = /bytes=(\d+)-(\d*)/.exec(request.headers.get('range') || '');
  const start = rm ? Number(rm[1]) : 0;
  const wantEnd = rm && rm[2] !== '' ? Number(rm[2]) : null;

  const isHls = new URL(request.url).searchParams.get('h') === '1';

  // Скачиваем файл целиком в кэш и отдаём буферными срезами.
  // Стрим-ответ через protocol.handle обрывается Chromium'ом после
  // первого байта (net::ERR_FAILED), а буферный Response — работает.
  const cached = audioCache.get(target);
  let entry = cached;
  if (!entry) {
    if (isHls) {
      try {
        entry = await downloadHls(target);
      } catch (e) {
        console.warn('[audio-proxy] hls failed:', e.message);
        return new Response('hls: ' + e.message, { status: 502 });
      }
      entry.at = Date.now();
      if (audioCache.size > 8) audioCache.delete(audioCache.keys().next().value);
      audioCache.set(target, entry);
      console.log('[audio-proxy] hls cached', entry.total, 'bytes');
    } else {
      let probe;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          probe = await net.fetch(target, { headers: { Range: 'bytes=0-0' } });
        } catch (e) {
          if (attempt === 2) return new Response(`upstream: ${e.message}`, { status: 502 });
          await new Promise((res) => setTimeout(res, 900 * (attempt + 1)));
          continue;
        }
        if (probe.status === 206 || probe.ok) break;
        console.log(`[audio-proxy] probe attempt ${attempt + 1} -> ${probe.status}`);
        await new Promise((res) => setTimeout(res, 900 * (attempt + 1)));
      }
      if (probe.status !== 206 && !probe.ok) {
        console.log('[audio-proxy] probe bad status', probe.status, 'for', target.slice(0, 80));
        return new Response(null, { status: probe.status });
      }
      const cr = probe.headers.get('content-range') || '';
      const total = Number((cr.match(/\/(\d+)$/) || [])[1] || 0);
      if (!total) {
        console.log('[audio-proxy] no total, cr=', cr, 'status=', probe.status, 'ct=', probe.headers.get('content-type'));
        return new Response(null, { status: 502 });
      }
      // Лимит: буфер целиком в памяти. Обычные треки 3–8 МБ, но бывают
      // многочасовые миксы на 170+ МБ — их тоже берём (память десктопа позволяет).
      if (total > 512 * 1024 * 1024) {
        console.log('[audio-proxy] too big total=', total, 'cr=', cr, 'ct=', probe.headers.get('content-type'));
        return new Response('too big', { status: 502 });
      }
      const type = probe.headers.get('content-type') || 'audio/mp4';
      const out = new Uint8Array(total);
      try {
        out.set(new Uint8Array(await probe.arrayBuffer()), 0);
        let next = 1;
        while (next < total) {
          const to = Math.min(next + AUDIO_CHUNK - 1, total - 1);
          // googlevideo иногда временно отдаёт 403 (троттлинг IP) —
          // повторяем с паузой, вместо мгновенного отказа плееру.
          let r = null;
          let lastStatus = 0;
          for (let attempt = 0; attempt < 4; attempt++) {
            r = await net.fetch(target, { headers: { Range: `bytes=${next}-${to}` } });
            lastStatus = r.status;
            if (r.status === 206 || r.ok) break;
            console.log(`[audio-proxy] chunk ${next} attempt ${attempt + 1} -> ${r.status}`);
            await new Promise((res) => setTimeout(res, 1500 * (attempt + 1)));
          }
          if (r.status !== 206 && !r.ok) throw new Error('chunk status ' + lastStatus);
          const b = new Uint8Array(await r.arrayBuffer());
          out.set(b, next);
          next = to + 1;
        }
      } catch (e) {
        console.warn('[audio-proxy] download failed:', e.message);
        return new Response(`upstream: ${e.message}`, { status: 502 });
      }
      entry = { buf: out, type, total, at: Date.now() };
      if (audioCache.size > 8) audioCache.delete(audioCache.keys().next().value);
      audioCache.set(target, entry);
      console.log('[audio-proxy] cached', total, 'bytes, mime=', type);
    }
  }

  const total = entry.total;
  const last = Math.min(wantEnd == null ? total - 1 : wantEnd, total - 1);
  if (last < start) {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${total}` } });
  }
  console.log('[audio-proxy] serve total=', total, 'start=', start, 'last=', last, 'cached=', !!cached);

  // без Range-заголовка отдаём файл целиком обычным 200
  if (!rm) {
    return new Response(entry.buf, {
      status: 200,
      headers: {
        'Content-Type': entry.type,
        'Content-Length': String(total),
        'Accept-Ranges': 'bytes',
        'Access-Control-Allow-Origin': '*',
      },
    });
  }

  return new Response(entry.buf.subarray(start, last + 1), {
    status: 206,
    headers: {
      'Content-Type': entry.type,
      'Content-Range': `bytes ${start}-${last}/${total}`,
      'Content-Length': String(last - start + 1),
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
      // схема зарегистрирована с corsEnabled — без этого заголовка
      // fetch() в рендерере падает с «Failed to fetch», а <audio> — с error 4
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Range': 'bytes',
    },
  });
}

/* Источник звука — общий модуль lib/resolve.js (десктоп и телефон),
   здесь только превращение служебных URL в duopiaudio://-прокси. */
const { resolveStream: resolveStreamImpl } = require('./lib/resolve');
const resolveStream = (track) => resolveStreamImpl(track, viaProxy);

/* ─────────────────────────── IPC ─────────────────────────── */

/* Обработчики IPC регистрируются и в ipcMain, и в таблице IPC_HANDLERS —
   по ней же работает локальный HTTP-мост для телефона (lib/server.js). */
const IPC_HANDLERS = {};
function handle(name, fn) {
  IPC_HANDLERS[name] = fn;
  ipcMain.handle(name, fn);
}

/* ─── очередь событий бота для мобильного клиента ─── */
const tgEventsQueue = [];
let tgEventsWaiter = null;
function pushTgEvent(evt) {
  tgEventsQueue.push(evt);
  if (tgEventsWaiter) {
    const w = tgEventsWaiter;
    tgEventsWaiter = null;
    w(tgEventsQueue.splice(0));
  }
}
function pollTgEvents(timeoutMs = 25000) {
  if (tgEventsQueue.length) return Promise.resolve(tgEventsQueue.splice(0));
  return new Promise((res) => {
    tgEventsWaiter = res;
    setTimeout(() => {
      if (tgEventsWaiter === res) {
        tgEventsWaiter = null;
        res([]);
      }
    }, timeoutMs);
  });
}

function registerIpc() {
  handle('app:open-file:take', () => {
    // рендерер готов — отдаём файл, с которым приложение открылось
    const p = pendingOpenFile;
    pendingOpenFile = null;
    return p ? { url: pathToFileURL(p).href, name: path.basename(p) } : null;
  });

  handle('app:info', () => {
    let mobile = null;
    try {
      mobile = `http://${require('./lib/server').lanIp()}:7391`;
    } catch {}
    return {
      version: app.getVersion(),
      platform: process.platform,
      isMac,
      isLinux,
      systemTheme: nativeTheme.shouldUseDarkColors ? 'dark' : 'light',
      versions: { electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node },
      mobile,
    };
  });

  handle('settings:get', () => {
    const all = store.all();
    // токен бота наружу не отдаём — рендереру он не нужен
    return { ...all, tg: { ...all.tg, token: '' }, mobileToken: null };
  });
  handle('settings:reset', async () => {
    await store.reset();
    app.relaunch();
    app.exit(0);
  });
  handle('settings:set', (_e, patch) => {
    const next = store.set(patch);
    if (patch && patch.sources) feedCache = { at: 0, data: null };
    if (patch && 'closeToTray' in patch) buildTray(); // трей появляется/исчезает
    return next;
  });

  handle('autolaunch:get', () => getAutolaunch());
  handle('autolaunch:set', (_e, v) => {
    setAutolaunch(v);
    store.set({ autolaunch: !!v });
    return getAutolaunch();
  });

  handle('import:parse', (_e, url) => importer.parse(url));
  handle('artist:info', (_e, name) => web.artistInfo(String(name || '')));
  handle('album:info', (_e, track) => web.albumInfo(track));

  handle('history:add', (_e, track) => {
    store.addHistory(track);
    return store.get('history');
  });
  handle('favorites:toggle', (_e, track) => {
    const added = store.toggleFavorite(track);
    return { added, favorites: store.get('favorites') };
  });
  handle('favorites:list', () => store.get('favorites'));
  handle('history:list', () => store.get('history'));

  handle('search:run', async (_e, { query, sources = {} }) => {
    const q = String(query || '').trim();
    if (!q) return { results: {}, errors: {} };
    const results = {};
    const errors = {};
    const jobs = [];

    if (sources.youtube !== false) {
      jobs.push(
        youtube
          .search(q, 20)
          .then((r) => (results.youtube = r))
          .catch((e) => (errors.youtube = e.message))
      );
    }
    if (sources.spotify !== false) {
      jobs.push(
        spotify
          .search(q, 20)
          .then((r) => (results.spotify = r))
          .catch((e) => (errors.spotify = e.message))
      );
    }
    if (sources.soundcloud !== false) {
      jobs.push(
        soundcloud
          .search(q, 20)
          .then((r) => (results.soundcloud = r))
          .catch((e) => (errors.soundcloud = e.message))
      );
    }
    if (sources.web !== false) {
      jobs.push(
        web
          .search(q, 20)
          .then((r) => (results.web = r))
          .catch((e) => (errors.web = e.message))
      );
    }
    if (sources.ng !== false) {
      jobs.push(
        newgrounds
          .search(q, 20)
          .then((r) => (results.ng = r))
          .catch((e) => (errors.ng = e.message))
      );
    }
    // карточки профилей исполнителей — отдельным списком, не треками
    let artists = [];
    if (sources.artists !== false) {
      jobs.push(
        web
          .searchArtists(q, 6)
          .then((r) => (artists = r))
          .catch((e) => console.warn('[search] artists failed:', e.message))
      );
    }

    await Promise.allSettled(jobs);
    return { results, errors, artists };
  });

  handle('feed:get', async (_e, force) => {
    if (!force && Date.now() - feedCache.at < 60 * 1000 && feedCache.data) return feedCache.data;
    const data = await feedLib.get(store.all());
    feedCache = { at: Date.now(), data };
    return data;
  });

  /* ─── музыка с устройства: папка «Музыка» (на ПК доступ разрешён всегда) ─── */
  handle('local:permission', () => ({ granted: true, desktop: true }));
  handle('local:list', async () => {
    const dir = path.join(os.homedir(), 'Music');
    const out = [];
    const seen = new Set();

    const walk = async (abs, rel, depth) => {
      let entries = [];
      try {
        entries = await fs.promises.readdir(abs, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (e.isDirectory()) {
          if (depth < 2) await walk(path.join(abs, e.name), rel + '/' + e.name, depth + 1);
          continue;
        }
        if (!e.isFile() || !localMusic.AUDIO_EXT.test(e.name)) continue;
        const r = (rel + '/' + e.name).replace(/^\//, '');
        if (seen.has(r)) continue;
        seen.add(r);
        out.push(localMusic.makeTrack(r, pathToFileURL(path.join(abs, e.name)).href));
      }
    };

    try {
      await fs.promises.access(dir, fs.constants.R_OK);
    } catch {
      return { granted: true, error: 'empty', tracks: [] };
    }
    await walk(dir, '', 0);
    out.sort((a, b) => String(a.title).localeCompare(String(b.title), 'ru'));
    return { granted: true, tracks: out };
  });

  handle('lyrics:get', async (_e, track) => {
    try {
      return await lyricsLib.fetchLyrics(track);
    } catch (e) {
      return { found: false, error: e.message };
    }
  });

  handle('yt:related', async (_e, videoId) => youtube.related(videoId, 15));
  handle('yt:home', async () => youtube.home(24));

  handle('stream:resolve', async (_e, track) => resolveStream(track));

  /* ——— telegram ——— */
  // Общий бот вшит дефолтом: вход обязателен, свой токен пользователям не нужен.
  // Ключ входа одноразовый: после использования сгорает и больше не принимается.
  handle('tg:start', async (_e, token) => {
    const saved = store.get('tg');
    const tok = String(token || '').trim() || SHARED_BOT.token;
    const b = ensureBot();
    const info = await b.start(tok, saved.chatId, saved.usedKeys || []);
    // другой экземпляр duopi держит поллинг бота: наше сообщение с кодом
    // ворует он — ждать бессмысленно, говорим об этом прямо
    await new Promise((r) => setTimeout(r, 1400));
    if (/409/.test(String(b.status().error || ''))) {
      b.stop();
      throw new Error('Бот занят другим окном duopi — закройте его и повторите вход');
    }
    store.set({ tg: { ...saved, token: tok } });
    return { ...info, botName: info.botName || SHARED_BOT.name, username: info.username || SHARED_BOT.username };
  });

  handle('tg:stop', () => logoutAccount());

  handle('tg:status', async () => {
    const b = ensureBot();
    const st = b.status();
    if (!st.connected && !testMode) {
      // бота нет — поднимаем на дефолтном (или сохранённом) токене
      try {
        const saved = store.get('tg');
        const info = await b.start(saved?.token || SHARED_BOT.token, saved.chatId, saved.usedKeys || []);
        return { ...b.status(), ...info, restored: true };
      } catch (e) {
        return { ...st, error: e.message };
      }
    }
    return st;
  });

  handle('tg:reply', async (_e, text) => ensureBot().notify(String(text || '')));
  handle('tg:sendNow', async (_e, track) => ensureBot().sendNow(track));

  // код привязки этого ПК к списку устройств аккаунта: показывается
  // в настройках и вводится в боте («Добавить устройство»)
  handle('tg:deviceCode', async () => {
    ensureIdentity();
    const tg = store.get('tg') || {};
    if (!tg.chatId) return null;
    const code = String(Math.floor(100000 + Math.random() * 900000));
    await syncStore
      .setPending(botApi, tg.chatId, code, { kind: 'device', deviceKind: 'pc', name: pcName, deviceId })
      .catch((e) => {
        console.warn('[sync] deviceCode:', e.message);
      });
    return { code, name: pcName };
  });

  // аватарка из Telegram — для профиля в приложении
  handle('tg:profilePhoto', async () => {
    const t = store.get('tg');
    if (!t?.userId) return null;
    return ensureBot().profilePhoto(t.userId);
  });

  // лайки, привязанные к аккаунту Telegram: источник истины — закреплённое
  // сообщение (читает и телефон, и ПК); локально храним зеркало для скорости
  handle('tg:likesGet', async () => {
    const chatId = store.get('tg')?.chatId;
    if (!chatId) return [];
    const local = (store.get('likes') || {})[chatId] || [];
    // тянем из Telegram не чаще раза в 15 секунд (buildMix зовёт часто)
    if (Date.now() - lastLikesPull < 15000) return local;
    lastLikesPull = Date.now();
    try {
      const st = await syncStore.read(botApi, chatId);
      if (st && Array.isArray(st.fav)) {
        // удаления с любого устройства: применяем к слиянию и к локальному списку
        const removed = syncStore.mergeRemoved(store.get('favRemoved'), st.removed);
        const merged = syncStore.applyRemoved(syncStore.mergeFav(local, st.fav), removed);
        pruneLocalLikes(chatId, merged, removed);
        return merged;
      }
    } catch (e) {
      console.warn('[sync] pull failed:', e.message);
    }
    return local;
  });
  handle('tg:likesSet', (_e, list) => {
    const chatId = store.get('tg')?.chatId;
    if (!chatId) return false;
    const all = store.get('likes') || {};
    all[chatId] = Array.isArray(list) ? list.slice(0, 500) : [];
    store.set({ likes: all });
    bot?.setLikes(all[chatId]);
    scheduleSyncPush(chatId, all[chatId]); // тихо уйдёт в Telegram
    return true;
  });

  // проверка всех музыкальных сервисов при запуске
  handle('services:check', async (_e, only) => {
    const targets = {
      youtube: 'https://www.youtube.com/',
      soundcloud: 'https://soundcloud.com/',
      spotify: 'https://open.spotify.com/',
      web: 'https://api.deezer.com/chart/0/tracks?limit=1',
      ng: 'https://www.newgrounds.com/audio/',
    };
    const keys = Array.isArray(only) && only.length ? only.filter((k) => targets[k]) : Object.keys(targets);
    // под VPN первый запрос часто падает или виснет на DNS: короткий таймаут
    // и до трёх попыток с растущей паузой, чтобы сервис не «отвалился» зря
    const one = async (key) => {
      const t0 = Date.now();
      const tries = key === 'ng' ? 2 : 3;
      let last;
      for (let i = 0; i < tries; i++) {
        try {
          if (key === 'ng') {
            // Newgrounds закрыт NG Guard — обычный fetch всегда получает 403;
            // проверяем через решатель (обходит Guard, ждёт до ~25 c)
            last = await newgrounds.ping();
          } else {
            const res = await net.fetch(targets[key], {
              redirect: 'follow',
              signal: AbortSignal.timeout(9000),
            });
            res.body?.cancel?.().catch(() => {});
            last = { ok: res.status >= 200 && res.status < 400, ms: Date.now() - t0, status: res.status };
          }
        } catch (e) {
          last = { ok: false, ms: Date.now() - t0, error: e.message || String(e) };
        }
        if (last.ok) return last;
        if (i < tries - 1) await new Promise((r) => setTimeout(r, 700 * (i + 1)));
      }
      return { ...last, retries: tries - 1 };
    };
    const out = {};
    await Promise.all(keys.map(async (k) => (out[k] = await one(k))));
    return out;
  });

  /* ——— окно ——— */
  handle('window:minimize', () => win?.minimize());
  handle('window:maximize', () => {
    if (!win) return false;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
    return win.isMaximized();
  });
  handle('window:close', () => win?.close());
  handle('window:isMaximized', () => !!win?.isMaximized());

  /* ——— мини-плеер ———
     Состояние плеера шлёт главный рендерер (player:push), команды мини-окна
     уходят назад тому же рендереру каналом бота duopi:tg — плеер живёт там. */
  handle('player:state', (_e, state) => {
    miniState = state && typeof state === 'object' ? state : null;
    if (mini && !mini.isDestroyed() && mini.isVisible()) mini.webContents.send('player:update', miniState);
    mprisUpdate(miniState); // waybar/hyprctl/playerctl видят текущий трек
    // подпись пункта меню «Пауза» ↔ «Воспроизвести»
    const playing = !!(miniState && miniState.playing);
    if (playing !== menuPlaying) {
      menuPlaying = playing;
      buildMenu();
    }
    return true;
  });
  handle('player:state:get', () => miniState);
  handle('player:command', (_e, action) => {
    const a = String(action || '');
    if (!/^(pause|resume|stop|next|prev)$/.test(a)) return false;
    send('duopi:tg', { type: 'control', action: a });
    return true;
  });
  handle('mini:expand', () => {
    // сначала прячем мини-окно, потом поднимаем главное: если фокус
    // отдать до скрытия, macOS уведёт его обратно вслед за мини-окном
    hideMini();
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      try {
        win.moveTop();
      } catch {}
      return true;
    }
    return false;
  });
  handle('mini:open', () => {
    // вручную: кнопка в плеере или пункт меню трея
    showMini();
    return true;
  });
  handle('mini:close', () => {
    closeMini();
    return true;
  });
  handle('window:opacity', (_e, v) => {
    // прозрачность окна (macOS/Windows); на Linux молча игнорируется
    try {
      win?.setOpacity(Math.max(0.4, Math.min(1, Number(v) || 1)));
      return true;
    } catch {
      return false;
    }
  });

  handle('shell:open', (_e, url) => {
    if (typeof url === 'string' && /^(https?):\/\//i.test(url)) shell.openExternal(url);
  });

  handle('theme:system', () => (nativeTheme.shouldUseDarkColors ? 'dark' : 'light'));

  handle('dialog:save', async (_e, opts) => {
    const r = await dialog.showSaveDialog(win, opts || {});
    return r.canceled ? null : r.filePath;
  });
}

/* ─────────────────────────── события бота ─────────────────────────── */

/**
 * Выход из аккаунта Telegram: бот гаснет с этого ПК (войти можно снова
 * через «Войти через бота»). Используется кнопкой «Выйти» в настройках
 * и отвязкой ПК в списке устройств бота.
 */
function logoutAccount() {
  const prev = store.get('tg');
  bot?.stop();
  // незакрытый ключ входа с телефона в закреплённом сообщении — чистим
  if (prev?.chatId) syncStore.write(botApi, prev.chatId, { pending: null, login: null }).catch(() => {});
  store.set({
    tg: {
      token: SHARED_BOT.token,
      chatId: null,
      userId: null,
      username: '',
      firstName: '',
      botName: SHARED_BOT.name,
      usedKeys: store.get('tg')?.usedKeys || [],
    },
  });
  return bot ? bot.status() : { connected: false };
}

function wireBot(opts = {}) {
  ensureIdentity();
  bot = new TgBot({
    onEvent: (evt) => {
      if (evt.type === 'login') {
        const prev = store.get('tg');
        // сгоревший ключ запоминаем навсегда — повторный вход им невозможен
        const usedKeys = Array.isArray(prev.usedKeys) ? prev.usedKeys : [];
        if (evt.code && !usedKeys.includes(evt.code)) usedKeys.push(evt.code);
        // входит ДРУГОЙ аккаунт — его устройство своё: чужой список
        // устройств и выбор управления не оставляем
        const switched = prev.chatId && String(prev.chatId) !== String(evt.chatId);
        store.set({
          tg: {
            ...prev,
            usedKeys: usedKeys.slice(-100),
            chatId: evt.chatId,
            userId: evt.userId,
            username: evt.username,
            firstName: evt.firstName,
            botName: evt.botName,
            ...(switched ? { devices: [], activeDevice: '' } : {}),
          },
        });
        // подгружаем лайки, привязанные к этому аккаунту Telegram
        bot.setLikes((store.get('likes') || {})[evt.chatId] || []);
        // синхронизационное закреплённое сообщение — канал данных для телефона
        syncStore.ensure(botApi, evt.chatId).catch((e) => console.warn('[sync] ensure:', e.message));
        send('duopi:tg', evt);
        pushTgEvent(evt);
        return;
      }
      // управление уходит выбранному устройству: свой ПК — сразу,
      // чужое (телефон/второй ПК) — через закреплённое сообщение
      const tg = store.get('tg') || {};
      if (tg.activeDevice && tg.activeDevice !== deviceId && tg.chatId) {
        syncStore
          .setCmd(botApi, tg.chatId, { id: tg.activeDevice, evt })
          .catch((e) => console.warn('[sync] cmd:', e.message));
      } else {
        send('duopi:tg', evt);
      }
      pushTgEvent(evt); // и в очередь для телефонов/планшетов
    },
    // ключ из другого устройства (телефон) — сверяем с pending в закреплённом
    onForeignCode: (chatId, code, from) => syncStore.confirmPhoneLogin(botApi, chatId, code, from),
    // управление списком устройств аккаунта (до 8 штук)
    devices: {
      pcName,
      selfId: deviceId,
      list: () => (store.get('tg') || {}).devices || [],
      active: () => (store.get('tg') || {}).activeDevice || '',
      setActive: (id) => store.set({ tg: { activeDevice: id || '' } }),
      // отвязка этого ПК из списка устройств бота = выход из аккаунта
      unlinkSelf: () => logoutAccount(),
      add: (dev) => {
        const list = (store.get('tg') || {}).devices || [];
        if (list.some((d) => d.id === dev.id)) return { ok: true };
        if (list.length >= 8) {
          return { ok: false, error: 'Лимит — 8 устройств на аккаунт. Удалите лишнее в «Настройках».' };
        }
        store.set({ tg: { devices: [...list, { ...dev, addedAt: Date.now() }] } });
        return { ok: true };
      },
      remove: (id) => {
        const list = (store.get('tg') || {}).devices || [];
        const dev = list.find((d) => d.id === id);
        if (dev) store.set({ tg: { devices: list.filter((d) => d.id !== id) } });
        return dev ? dev.name : null;
      },
      // код привязки из приложения: сверяем с pending в закреплённом сообщении
      verifyCode: async (code) => {
        const chatId = (store.get('tg') || {}).chatId;
        if (!chatId) return null;
        const st = await syncStore.read(botApi, chatId);
        const p = st && st.pending;
        if (!p || p.kind !== 'device' || String(p.code) !== String(code)) return null;
        if (Date.now() - (p.ts || 0) > 15 * 60 * 1000) return null;
        await syncStore.setPending(botApi, chatId, null).catch(() => {});
        return {
          id: p.deviceId || crypto.randomBytes(4).toString('hex'),
          name: String(p.name || 'Устройство').slice(0, 40),
          kind: p.deviceKind === 'phone' ? 'phone' : 'pc',
        };
      },
    },
  });

  // общий бот поднимается сразу на дефолтном токене
  const saved = store.get('tg');
  const tok = saved?.token || SHARED_BOT.token;
  if (saved && !saved.token) store.set({ tg: { ...saved, token: SHARED_BOT.token, botName: SHARED_BOT.name } });
  const tryStart = (attempt) => {
    bot
      .start(tok, saved?.chatId, saved?.usedKeys || [])
      .then((info) => {
        console.log('[tg] bot ready:', info.username);
        if (saved?.chatId) bot.setLikes((store.get('likes') || {})[saved.chatId] || []);
        // закреплённое сообщение для синхронизации с телефоном
        if (saved?.chatId) syncStore.ensure(botApi, saved.chatId).catch((e) => console.warn('[sync] ensure:', e.message));
      })
      .catch((e) => {
        console.warn('[tg] bot start failed:', e.message);
        // VPN мог моргнуть — сначала с нарастающей паузой, потом раз в минуту,
        // пока сеть не вернётся (иначе бот молча оставался бы выключенным)
        setTimeout(() => tryStart(attempt + 1), attempt < 3 ? (attempt === 1 ? 8000 : 30000) : 60000);
      });
  };
  // autoStart:false — бот создан, но поллинг не поднимаем (тестовый инстанс:
  // вход по кнопке запускает его через ensureBot/сам tg:start)
  if (opts.autoStart !== false) {
    tryStart(1);
    startSupportBot();
  }
}

/** Гарантирует, что объект бота существует (вход и статус не падают). */
function ensureBot() {
  if (!bot) wireBot({ autoStart: !testMode });
  return bot;
}

/* ─── отдельный бот поддержки ───
   Пульт и вход остаются в общем боте, а сюда пишут о проблемах:
   кнопка «🆘 Поддержка» в главном боте становится ссылкой на него. */
let supportBot = null;
let supTries = 0;

function startSupportBot() {
  if (supportBot) return;
  const b = new SupportBot();
  supportBot = b;
  b.start(SUPPORT_BOT.token)
    .then((info) => {
      supTries = 0;
      console.log('[sup] support bot ready:', info.username);
      bot?.setSupportUrl(`https://t.me/${info.username || SUPPORT_BOT.username}`);
    })
    .catch((e) => {
      console.warn('[sup] support bot start failed:', e.message);
      if (supportBot === b) supportBot = null;
      // VPN мог моргнуть — сначала быстро, потом раз в минуту, пока сеть не вернётся
      supTries++;
      setTimeout(startSupportBot, supTries < 3 ? 15000 : 60000);
    });
}

/* ─────────────────────────── запуск ─────────────────────────── */

/* Команды бота для ЭТОГО устройства: когда бот управляет чужим
   устройством, оно читает канал из закреплённого сообщения сам;
   цикл ниже нужен, если поллинг ведёт другой экземпляр duopi. */
let lastCmdTs = 0;

function startCmdLoop() {
  setInterval(async () => {
    const tg = store.get('tg') || {};
    if (!tg.chatId || !deviceId) return;
    try {
      const st = await syncStore.read(botApi, tg.chatId);
      const cmd = st && st.cmd;
      if (!cmd || cmd.id !== deviceId || !cmd.ts || cmd.ts === lastCmdTs) return;
      lastCmdTs = cmd.ts;
      // команда живёт 30 секунд — старое не выполняем задним числом
      if (Date.now() - cmd.ts < 30000 && cmd.evt) send('duopi:tg', cmd.evt);
      syncStore.clearCmd(botApi, tg.chatId).catch(() => {});
    } catch {
      /* сеть моргнула — пробуем в следующий тик */
    }
  }, 3000);
}

app.whenReady().then(() => {
  // DUOPI_TEST=1 — тестовый инстанс для скриншотов: без автозапуска ботов,
  // сервера, лог-бота и MPRIS, чтобы не конфликтовать с работающим приложением
  testMode = process.env.DUOPI_TEST === '1';
  if (!testMode) logbot.install(app.getVersion());
  store = new Store();
  ensureIdentity();
  protocol.handle('duopiaudio', audioProxy);
  buildMenu();
  registerIpc();
  // запуск через ассоциацию файлов: путь заберёт рендерер после загрузки
  openMediaFile(mediaFileFromArgv(process.argv));
  if (!testMode) {
    wireBot();
    startCmdLoop();
  } else {
    // тестовый инстанс: объект бота есть (вход по кнопке работает),
    // но поллинг не поднимаем — его может держать основное окно duopi
    wireBot({ autoStart: false });
  }
  // прогрев NG Guard в фоне: первый запрос к Newgrounds решает
  // браузерный челлендж (~10–25 c) — лучше сделать это заранее,
  // чем заставлять пользователя ждать при первом поиске/обновлении ленты
  if (!testMode && store.all()?.sources?.ng !== false) {
    guard.solveGuard().catch(() => {});
  }
  createWindow();
  buildTray(); // трей и MPRIS — если включены
  initMpris(); // в тестовом режиме тоже: MPRIS-имя не конфликтует с ботами
  wireShortcuts();

  // мобильный доступ: интерфейс и API по локальной сети (iPhone/Android)
  if (!testMode)
    try {
      let tok = store.get('mobileToken');
      if (!tok) {
        tok = crypto.randomBytes(6).toString('hex');
        store.set({ mobileToken: tok });
      }
      startServer({
        rootDir: __dirname,
        handlers: IPC_HANDLERS,
        tgEvents: pollTgEvents,
        audioProxy,
        token: tok,
        port: 7391,
      });
    } catch (e) {
      console.warn('[mobile] start failed:', e.message);
    }

  youtube.warm();

  nativeTheme.on('updated', () => send('theme:updated', nativeTheme.shouldUseDarkColors ? 'dark' : 'light'));

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('second-instance', (_e, argv) => {
  // повторный запуск с файлом (двойной клик по треку) — открываем его
  openMediaFile(mediaFileFromArgv(argv));
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

// macOS: открытие аудиофайла через Finder/Quick Look
app.on('open-file', (e, p) => {
  e.preventDefault();
  openMediaFile(p);
});

app.on('window-all-closed', () => {
  if (!isMac) app.quit();
});

app.on('before-quit', () => {
  isQuiting = true;
  bot?.stop();
  supportBot?.stop();
  closeMini();
  logbot.flush(); // успеваем отправить накопленное
});
