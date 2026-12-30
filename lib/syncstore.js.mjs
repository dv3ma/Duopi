'use strict';

/**
 * Синхронизация данных через закреплённое сообщение бота.
 *
 * Почему так: бот НЕ видит собственные сообщения в getUpdates — значит
 * передать данные «десктоп → телефон» через очередь обновлений нельзя.
 * Единственный рабочий канал без сервера — закреплённое сообщение в
 * приватном чате: getChat отдаёт pinned_message, а pinChatMessage в
 * приватных чатах разрешён. Оба устройства читают через getChat и пишут
 * через editMessageText; long-polling (getUpdates) остаётся только у
 * десктопа, поэтому конфликта 409 между устройствами нет.
 *
 * Формат сообщения (две строки):
 *   duopi-sync:1 {"ts":…,"pending":{…}|null,"login":{…}|null}
 *   F1:<base64(gzip(JSON избранного))>  или  F0:<JSON>
 *
 * «pending» — одноразовый ключ входа с телефона: телефон пишет его,
 * десктоп, получив /start <код>, сверяет и отвечает полем «login».
 */

const MARK = 'duopi-sync:1';
const MAX_LEN = 3900; // лимит сообщения — 4096, оставляем запас
const PENDING_TTL = 15 * 60 * 1000;
// «надгробия» удалённых треков: uid → метка времени удаления.
// Без них union-слияние воскрешало треки, удалённые на другом устройстве.
const REMOVED_MAX = 80; // сколько меток храним (свежие вперёд)
const REMOVED_TTL = 180 * 24 * 3600 * 1000; // и не старше полугода

/* ─────────────── сжатие избранного ─────────────── */

function b64encode(bytes) {
  let bin = '';
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  }
  return btoa(bin);
}

function b64decode(str) {
  const bin = atob(str);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function gzip(str) {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const stream = new Blob([str]).stream().pipeThrough(new CompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return null;
  }
}

async function gunzip(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return await new Response(stream).text();
}

async function encodeRaw(items) {
  const json = JSON.stringify(items);
  const gz = await gzip(json);
  return gz ? 'F1:' + b64encode(gz) : 'F0:' + json;
}

/** Кодирует список избранного так, чтобы влезло в одно сообщение.
    ВАЖНО: сначала снимаются поля (обложка, альбом, длительность),
    и только если и это не помогает — урезается хвост. Раньше здесь
    сразу отрезался хвост списка, из-за чего в закрепе оставалось
    ~23 трека из 48 и избранное на втором устройстве «уменьшалось». */
async function encodeFav(list) {
  const items = Array.isArray(list) ? list : [];
  const fits = async (arr) => {
    const l = await encodeRaw(arr);
    return MARK.length + 1 + l.length + 2 <= MAX_LEN ? l : null;
  };

  // 1. целиком
  let line = await fits(items);
  if (line) return line;

  // 2. без обложек — обложки восстанавливаются локально (healArt)
  const noArt = items.map((t) => {
    const { art, ...rest } = t || {};
    return rest;
  });
  line = await fits(noArt);
  if (line) return line;

  // 3. минимальные записи: только то, без чего трек не восстановить
  //    на другом устройстве (uid, имя, исполнитель, источник, дата)
  const minimal = items.map((t) => {
    const { uid, title, artist, source, addedAt } = t || {};
    return { uid, title, artist, source, addedAt };
  });
  line = await fits(minimal);
  if (line) return line;

  // 4. совсем маленькие устройства (старые версии с коротким лимитом):
  //    бинарный поиск самого длинного префикса (список отсортирован —
  //    свежие вперёд). Это крайний случай — фиксируем в лог.
  let lo = 1;
  let hi = minimal.length;
  let best = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const cand = await encodeRaw(minimal.slice(0, mid));
    if (MARK.length + 1 + cand.length + 2 <= MAX_LEN) {
      best = cand;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (best) {
    console.warn(
      `[sync] encodeFav: не влезло ${minimal.length} треков — сохранено ${lo}`
    );
    return best;
  }
  return 'F0:[]';
}

/* ─────────────── удаления (надгробия) ─────────────── */

/**
 * Слияние карт удалений: uid → метка времени удаления.
 * Побеждает более свежая метка; старые и лишние выкидываем.
 */
function mergeRemoved(...maps) {
  const out = {};
  for (const m of maps) {
    for (const [uid, ts] of Object.entries(m || {})) {
      if (typeof ts !== 'number') continue;
      if (!out[uid] || ts > out[uid]) out[uid] = ts;
    }
  }
  const now = Date.now();
  const alive = Object.entries(out).filter(([, ts]) => now - ts < REMOVED_TTL);
  alive.sort((a, b) => b[1] - a[1]); // свежие вперёд
  return Object.fromEntries(alive.slice(0, REMOVED_MAX));
}

/**
 * Применить удаления к списку: трек выкидывается, если его удалили ПОЗЖЕ,
 * чем он был добавлен (пере-добавление после удаления побеждает).
 */
function applyRemoved(list, removed) {
  if (!removed || !Object.keys(removed).length) return Array.isArray(list) ? list : [];
  return (Array.isArray(list) ? list : []).filter((t) => {
    if (!t || !t.uid) return false;
    const ts = removed[t.uid];
    return !(ts && ts > (t.addedAt || 0));
  });
}

async function decodeFav(line) {
  if (!line) return null;
  try {
    if (line.startsWith('F1:')) return JSON.parse(await gunzip(b64decode(line.slice(3))));
    if (line.startsWith('F0:')) return JSON.parse(line.slice(3));
  } catch (e) {
    console.warn('[sync] decodeFav:', e.message);
  }
  return null;
}

/* ─────────────── чтение / запись ─────────────── */

/** Прочитать закреплённое сообщение: { messageId, pending, login, fav }. */
async function read(api, chatId) {
  if (!chatId) return null;
  const chat = await api('getChat', { chat_id: chatId }, 15000);
  const text = chat?.pinned_message?.text;
  if (typeof text !== 'string' || !text.startsWith(MARK)) return null;
  const nl = text.indexOf('\n');
  let hot = {};
  try {
    hot = JSON.parse(nl < 0 ? text.slice(MARK.length) : text.slice(MARK.length, nl));
  } catch {
    hot = {};
  }
  const fav = nl < 0 ? [] : await decodeFav(text.slice(nl + 1));
  return {
    messageId: chat.pinned_message.message_id,
    ts: hot.ts || 0,
    pending: hot.pending || null,
    login: hot.login || null,
    cmd: hot.cmd || null,
    removed: hot.removed || null,
    fav: Array.isArray(fav) ? fav : [],
  };
}

/** Создать закреплённое сообщение, если его ещё нет. Вернёт message_id. */
async function ensure(api, chatId) {
  if (!chatId) return null;
  let st = null;
  try {
    st = await read(api, chatId);
  } catch (e) {
    console.warn('[sync] ensure read:', e.message);
  }
  if (st?.messageId) return st.messageId;
  try {
    const msg = await api(
      'sendMessage',
      { chat_id: chatId, text: MARK + ' {}', disable_notification: true },
      15000
    );
    await api('pinChatMessage', { chat_id: chatId, message_id: msg.message_id, disable_notification: true }, 15000);
    console.log('[sync] pinned message created for', chatId);
    return msg.message_id;
  } catch (e) {
    console.warn('[sync] ensure:', e.message);
    return null;
  }
}

/**
 * Записать patch в закреплённое сообщение (read → merge → edit).
 * patch: { fav?, pending?, login?, cmd? } — отсутствующие ключи сохраняются.
 */
async function write(api, chatId, patch = {}) {
  if (!chatId) return false;
  let st = null;
  try {
    st = await read(api, chatId);
  } catch (e) {
    console.warn('[sync] write read:', e.message);
  }
  if (!st) {
    const id = await ensure(api, chatId);
    if (!id) return false;
    try {
      st = await read(api, chatId);
    } catch {
      st = null;
    }
    if (!st) return false;
  }
  const hot = {
    v: 1,
    ts: Date.now(),
    pending: 'pending' in patch ? patch.pending : st.pending,
    login: 'login' in patch ? patch.login : st.login,
    cmd: 'cmd' in patch ? patch.cmd : st.cmd,
    removed: mergeRemoved(st.removed, patch.removed),
  };
  // пере-добавленный трек больше не «удалён»: выкидываем его метку
  // из объединённого списка, иначе старая метка воскресала при каждом
  // merge и однажды съедала трек с более старым addedAt
  if (Array.isArray(patch.fav)) {
    for (const t of patch.fav) {
      if (t && t.addedAt && hot.removed[t.uid] && hot.removed[t.uid] < t.addedAt) {
        delete hot.removed[t.uid];
      }
    }
  }
  if (!Object.keys(hot.removed).length) delete hot.removed;
  const fav = 'fav' in patch ? patch.fav : st.fav;
  const favLine = await encodeFav(fav || []);
  const text = MARK + ' ' + JSON.stringify(hot) + '\n' + favLine;
  try {
    await api('editMessageText', { chat_id: chatId, message_id: st.messageId, text }, 15000);
    return true;
  } catch (e) {
    if (/not modified/i.test(e.message)) return true;
    console.warn('[sync] write:', e.message);
    return false;
  }
}

/* ─────────────── вход с телефона ─────────────── */

/** Телефон армирует ключ входа: pending = { code, ts } (+ метаданные устройства). */
function setPending(api, chatId, code, extra = {}) {
  return write(api, chatId, {
    pending: code ? { code: String(code), ts: Date.now(), ...extra } : null,
  });
}

/* ─────────────── команды для устройств ─────────────── */

/**
 * Команда для конкретного устройства: бот (на десктопе) пишет её сюда,
 * устройство-цель читает через getChat и выполняет. Так один бот
 * управляет разными устройствами аккаунта без сервера.
 */
function setCmd(api, chatId, cmd) {
  return write(api, chatId, { cmd: cmd ? { ...cmd, ts: Date.now() } : null });
}

/** Устройство выполнило команду — чистим канал. */
function clearCmd(api, chatId) {
  return write(api, chatId, { cmd: null });
}

/**
 * Десктоп получил /start <код>, который не совпал с его собственным ключом:
 * проверяем, не ключ ли это телефона, и подтверждаем вход полем login.
 * Возвращает payload события login или null.
 */
async function confirmPhoneLogin(api, chatId, code, from) {
  try {
    const st = await read(api, chatId);
    if (!st || !st.pending) return null;
    const p = st.pending;
    if (String(p.code) !== String(code)) return null;
    if (Date.now() - (p.ts || 0) > PENDING_TTL) return null;
    // код привязки устройства — это не ключ входа
    if (p.kind === 'device') return null;
    const login = {
      code: String(code),
      chatId,
      userId: (from && from.id) || null,
      username: (from && from.username) || '',
      firstName: (from && from.first_name) || '',
      ts: Date.now(),
    };
    // телефон пишет о себе имя/ид — чтобы сразу попасть в список устройств
    if (p.deviceId) {
      login.device = {
        id: String(p.deviceId),
        name: String(p.name || 'Телефон').slice(0, 40),
        kind: p.deviceKind === 'phone' ? 'phone' : 'pc',
      };
    }
    await write(api, chatId, { pending: null, login });
    console.log('[sync] phone login confirmed for', chatId);
    return login;
  } catch (e) {
    console.warn('[sync] confirmPhoneLogin:', e.message);
    return null;
  }
}

/* ─────────────── слияние избранного ─────────────── */

/**
 * Объединение списков по uid: побеждает запись с более свежим addedAt
 * (LWW по каждому треку) — удаления не откатывают чужие добавления.
 */
/** Дозаполнить поля, которых нет в src, но есть в other (album, art, …) */
function pickMissing(src, other) {
  const out = {};
  for (const k of Object.keys(other || {})) {
    if (other[k] !== undefined && other[k] !== '' && (src[k] === undefined || src[k] === '' || src[k] === null)) {
      out[k] = other[k];
    }
  }
  return out;
}

function mergeFav(...lists) {
  const map = new Map();
  for (const list of lists) {
    for (const t of list || []) {
      if (!t || !t.uid) continue;
      const prev = map.get(t.uid);
      if (!prev) {
        map.set(t.uid, t);
        continue;
      }
      // Побеждает запись с более свежим addedAt, НО запись без обложки
      // не затирает запись с обложкой: закреплённое сообщение экономит
      // место и часто хранит треки без art — раньше именно из-за этого
      // избранное теряло обложки после каждой синхронизации.
      // При равных датах — более полная запись (в сообщении может лежать
      // урезанная версия без альбома/длительности).
      const at = (x) => x.addedAt || 0;
      const src =
        at(t) > at(prev)
          ? t
          : at(t) < at(prev)
            ? prev
            : Object.keys(t).length >= Object.keys(prev).length
              ? t
              : prev;
      const other = src === t ? prev : t;
      map.set(t.uid, { ...src, ...pickMissing(src, other) });
    }
  }
  return [...map.values()].sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
}

module.exports = {
  MARK,
  read,
  write,
  ensure,
  setPending,
  confirmPhoneLogin,
  setCmd,
  clearCmd,
  mergeFav,
  mergeRemoved,
  applyRemoved,
  encodeFav,
  decodeFav,
};
