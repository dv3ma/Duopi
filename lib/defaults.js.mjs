'use strict';

/**
 * Заводские настройки и общий бот — без electron/fs.
 * Используется и десктопным Store (lib/settings.js), и локальным ядром
 * мобильного приложения (core/store.js): одно место правды для обоих.
 */

/**
 * Общий бот duopi — один на всех пользователей.
 * Токен вшит дефолтом (в закодированном виде): приложение без входа
 * через него не работает. Схема: XOR с ключом «duopi» → base64.
 */
const BOT_TOKEN_ENC = 'XEddR1pVRF1JWV40LjdaAE0CFgYDPgNHJQ5EWiMhDwcGJRoPNzYbDVwgQjwrVA==';

function decodeBotToken() {
  const key = 'duopi';
  // atob есть и в Node (≥16), и в браузере — Buffer не нужен
  const raw = atob(BOT_TOKEN_ENC);
  let out = '';
  for (let i = 0; i < raw.length; i++) out += String.fromCharCode(raw.charCodeAt(i) ^ key.charCodeAt(i % key.length));
  return out;
}

const SHARED_BOT = Object.freeze({
  token: decodeBotToken(),
  username: 'duopimusic_bot',
  name: 'duopi music',
});

/**
 * Отдельный бот поддержки (@duopisupport_bot): пульт и вход — в общем
 * боте, сюда пишут о проблемах. Токен зашифрован тем же способом.
 */
const SUPPORT_BOT_TOKEN_ENC = 'XENWQ1lQRFpEWF40LjcGXAAYFFAwQwI6ACcAV0cAFAU4BCccQj08ASoSF0FdVA==';

function decodeSupportBotToken() {
  const key = 'duopi';
  const raw = atob(SUPPORT_BOT_TOKEN_ENC);
  let out = '';
  for (let i = 0; i < raw.length; i++) out += String.fromCharCode(raw.charCodeAt(i) ^ key.charCodeAt(i % key.length));
  return out;
}

const SUPPORT_BOT = Object.freeze({
  token: decodeSupportBotToken(),
  username: 'duopisupport_bot',
  name: 'Duopi Support',
  url: 'https://t.me/duopisupport_bot',
});

const DEFAULTS = {
  onboarded: false,
  lang: 'ru',
  theme: 'dark', // dark | light | system | amoled | lite
  accent: 'violet', // см. SWATCH_COLORS в src/js/app.js
  animations: true, // плавные анимации интерфейса
  autolaunch: false,
  sources: { youtube: true, spotify: true, soundcloud: true, web: true, ng: true },
  tg: {
    token: SHARED_BOT.token,
    chatId: null,
    userId: null,
    username: '',
    firstName: '',
    botName: SHARED_BOT.name,
    usedKeys: [], // сгоревшие одноразовые ключи входа
    devices: [], // устройства аккаунта: [{ id, name, kind, addedAt }], до 8
    activeDevice: '', // каким устройством управляет бот ('' = этот ПК)
  },
  likes: {}, // избранное по аккаунтам Telegram: { [chatId]: [треки] }
  favRemoved: {}, // «надгробия»: uid → время удаления из избранного (чтобы union-слияние не воскрешало треки)
  favorites: [],
  history: [],
  volume: 0.85,
  reducedMotion: false,
  // боковая панель
  sidePos: 'left', // left | right
  sideSources: true, // блок источников в панели
  sideProfile: true, // блок профиля внизу панели
  sidebarW: 236,
  sidebarCollapsed: false,
  sideHover: true, // разворачивать свёрнутую панель при наведении
  // Telegram-бот
  tgRemote: true, // команды бота управляют плеером
  tgNotify: false, // боту уходит «сейчас играет» при смене трека
  tgLikesSync: true, // лайки подтягиваются с аккаунта при запуске
  // система
  serviceCheck: true, // проверка доступности источников при запуске
};

/** Рекурсивное слияние patch в base (массивы и примитивы перезаписываются) */
function mergeSettings(base, patch) {
  for (const [k, v] of Object.entries(patch || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object' && !Array.isArray(base[k])) {
      base[k] = mergeSettings(base[k], v);
    } else {
      base[k] = v;
    }
  }
  return base;
}

module.exports = {
  BOT_TOKEN_ENC,
  decodeBotToken,
  SHARED_BOT,
  SUPPORT_BOT_TOKEN_ENC,
  decodeSupportBotToken,
  SUPPORT_BOT,
  DEFAULTS,
  mergeSettings,
};
