'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const on = (channel, cb) => {
  const handler = (_e, payload) => cb(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

// ранние настройки: подтягиваем сразу в preload и применяем тему/акцент
// до первого кадра, чтобы окно не мигало исходным состоянием
const earlySettings = ipcRenderer.invoke('settings:get').then(
  (s) => {
    try {
      if (s && typeof document !== 'undefined' && document.documentElement) {
        const root = document.documentElement;
        const sysLight =
          typeof window !== 'undefined' &&
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-color-scheme: light)').matches;
        root.dataset.theme = s.theme === 'system' ? (sysLight ? 'light' : 'dark') : s.theme || 'dark';
        if (s.accent) root.dataset.accent = s.accent;
      }
    } catch (e) {
      console.warn('[preload] early theme failed', e);
    }
    return s;
  },
  (e) => {
    console.warn('[preload] early settings failed', e);
    return null;
  }
);

contextBridge.exposeInMainWorld('duopi', {
  info: () => ipcRenderer.invoke('app:info'),

  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    getEarly: () => earlySettings,
    set: (patch) => ipcRenderer.invoke('settings:set', patch),
    reset: () => ipcRenderer.invoke('settings:reset'),
  },

  autolaunch: {
    get: () => ipcRenderer.invoke('autolaunch:get'),
    set: (v) => ipcRenderer.invoke('autolaunch:set', v),
  },

  history: {
    add: (track) => ipcRenderer.invoke('history:add', track),
    list: () => ipcRenderer.invoke('history:list'),
  },

  favorites: {
    toggle: (track) => ipcRenderer.invoke('favorites:toggle', track),
    list: () => ipcRenderer.invoke('favorites:list'),
  },

  local: {
    permission: () => ipcRenderer.invoke('local:permission'),
    list: () => ipcRenderer.invoke('local:list'),
  },

  search: (query, sources) => ipcRenderer.invoke('search:run', { query, sources }),
  artist: (name) => ipcRenderer.invoke('artist:info', name),
  import: (url) => ipcRenderer.invoke('import:parse', url),
  album: (track) => ipcRenderer.invoke('album:info', track),
  feed: (force) => ipcRenderer.invoke('feed:get', !!force),
  lyrics: (track) => ipcRenderer.invoke('lyrics:get', track),
  related: (videoId) => ipcRenderer.invoke('yt:related', videoId),
  home: () => ipcRenderer.invoke('yt:home'),
  resolve: (track) => ipcRenderer.invoke('stream:resolve', track),

  tg: {
    start: (token) => ipcRenderer.invoke('tg:start', token),
    stop: () => ipcRenderer.invoke('tg:stop'),
    status: () => ipcRenderer.invoke('tg:status'),
    reply: (text) => ipcRenderer.invoke('tg:reply', text),
    sendNow: (track) => ipcRenderer.invoke('tg:sendNow', track),
    profilePhoto: () => ipcRenderer.invoke('tg:profilePhoto'),
    deviceCode: () => ipcRenderer.invoke('tg:deviceCode'),
    likesGet: () => ipcRenderer.invoke('tg:likesGet'),
    likesSet: (list) => ipcRenderer.invoke('tg:likesSet', list),
    onEvent: (cb) => on('duopi:tg', cb),
  },

  services: {
    check: (only) => ipcRenderer.invoke('services:check', only),
  },

  window: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    maximize: () => ipcRenderer.invoke('window:maximize'),
    close: () => ipcRenderer.invoke('window:close'),
    isMaximized: () => ipcRenderer.invoke('window:isMaximized'),
    opacity: (v) => ipcRenderer.invoke('window:opacity', v),
    onState: (cb) => on('window:state', cb),
  },

  shell: { open: (url) => ipcRenderer.invoke('shell:open', url) },

  // плеер: состояние уходит в main (оттуда — в мини-плеер при сворачивании),
  // команды мини-окна возвращаются в главный рендерер, где живёт сам плеер
  player: {
    push: (state) => ipcRenderer.invoke('player:state', state),
    get: () => ipcRenderer.invoke('player:state:get'),
    command: (action) => ipcRenderer.invoke('player:command', action),
    onUpdate: (cb) => on('player:update', cb),
    expand: () => ipcRenderer.invoke('mini:expand'),
    open: () => ipcRenderer.invoke('mini:open'),
    close: () => ipcRenderer.invoke('mini:close'),
  },

  // ассоциация файлов: приложение открылось с аудиофайлом
  onOpenFile: (cb) => on('app:open-file', cb),
  takeOpenFile: () => ipcRenderer.invoke('app:open-file:take'),

  theme: {
    system: () => ipcRenderer.invoke('theme:system'),
    onUpdated: (cb) => on('theme:updated', cb),
  },
  dialog: { save: (opts) => ipcRenderer.invoke('dialog:save', opts) },
});
