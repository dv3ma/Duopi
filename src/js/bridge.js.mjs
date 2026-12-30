/**
 * Мост window.duopi для мобильного приложения (Android).
 *
 * В Electron этот скрипт ничего не делает — там API приходит из preload.
 * На телефоне интерфейс, данные и звук живут в одном приложении:
 * все вызовы уходят в локальное ядро (core.js → window.__duopiCore),
 * компьютер и IP-адрес не нужны. Управление через бота здесь не
 * реализовано — бот на телефоне работает только для входа и
 * синхронизации треков (см. core/entry.js).
 */
(function () {
  if (window.duopi) return; // Electron: API уже есть из preload

  const core = window.__duopiCore;
  if (!core) {
    console.error('[bridge] core.js не загружен — вызовы недоступны');
    return;
  }
  const invoke = core.invoke;

  // признак нативного приложения: раскладка без боковой панели,
  // вкладки снизу, поиск — отдельная вкладка (см. styles/mobile.css)
  document.documentElement.classList.add('bridge');

  window.duopi = {
    __bridge: true, // маркер: локальное ядро (не Electron)
    __offline: () => false,

    info: () => invoke('app:info'),

    settings: {
      get: () => invoke('settings:get'),
      getEarly: () => core.getEarly(),
      set: (patch) => invoke('settings:set', patch),
      reset: async () => {
        await invoke('settings:reset');
        location.reload(); // как relaunch на десктопе
      },
    },

    autolaunch: {
      get: () => invoke('autolaunch:get').catch(() => false),
      set: (v) => invoke('autolaunch:set', v).catch(() => false),
    },

    history: {
      add: (track) => invoke('history:add', track),
      list: () => invoke('history:list'),
    },

    favorites: {
      toggle: (track) => invoke('favorites:toggle', track),
      list: () => invoke('favorites:list'),
    },

    local: {
      permission: () => invoke('local:permission'),
      list: () => invoke('local:list'),
    },

    search: (query, sources) => invoke('search:run', { query, sources }),
    artist: (name) => invoke('artist:info', name),
    artistSimilar: (name) => invoke('artist:similar', String(name || '')),
    import: (url) => invoke('import:parse', url),
    album: (track) => invoke('album:info', track),
    feed: (force) => invoke('feed:get', !!force),
    lyrics: (track) => invoke('lyrics:get', track),
    related: (videoId) => invoke('yt:related', videoId),
    home: () => invoke('yt:home'),
    resolve: (track) => invoke('stream:resolve', track),

    tg: {
      start: (token) => invoke('tg:start', token),
      stop: () => invoke('tg:stop'),
      status: () => invoke('tg:status'),
      reply: (text) => invoke('tg:reply', text),
      sendNow: (track) => invoke('tg:sendNow', track),
      profilePhoto: () => invoke('tg:profilePhoto'),
      deviceCode: () => invoke('tg:deviceCode'),
      likesGet: (force) => invoke('tg:likesGet', !!force),
      likesSet: (list) => invoke('tg:likesSet', list),
      // на телефоне из бота приходит только подтверждение входа —
      // остальные события (управление) десктопные
      onEvent: (cb) => core.on('duopi:tg', cb),
    },

    services: {
      check: (only) => invoke('services:check', only),
    },

    window: {
      minimize: () => {},
      maximize: () => {},
      close: () => {},
      isMaximized: () => false,
      opacity: () => true,
      onState: () => () => {},
    },

    shell: { open: (url) => window.open(url, '_blank', 'noopener') },
    theme: {
      system: () => Promise.resolve('dark'),
      onUpdated: () => () => {},
    },
    dialog: { save: () => Promise.resolve(null) },
  };
})();
