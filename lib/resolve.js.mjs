'use strict';

/**
 * Поиск ИСТОЧНИКА звука трека: YouTube → SoundCloud → 30-сек превью.
 *
 * Общий для десктопа (main.js) и мобильного ядра (core/entry.js) —
 * разница только в `wrap(url, opts)`, который превращает служебные URL
 * в playable:
 *   • десктоп: duopiaudio:// (прокси с Range);
 *   • телефон: прямая ссылка, а SoundCloud HLS скачивается в blob.
 */

const youtube = require('./youtube');
const soundcloud = require('./soundcloud');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * YouTube-фолбэк: перебирает несколько найденных видео, а не только первое.
 * Часть видео сейчас отдаёт bot-check (LOGIN_REQUIRED) — пока есть хоть один
 * рабочий кандидат, трек играет целиком. Кандидаты сортируются по близости
 * длительности к оригиналу, чтобы не зацепить кавер/клип.
 */
async function ytFullFallback(q, expected, wrap) {
  const seen = new Set();
  const cands = [];
  for (let round = 0; round < 2 && !cands.length; round++) {
    if (round) await sleep(700);
    for (const suffix of [' official audio', '']) {
      try {
        const list = await youtube.search(q + suffix, 8);
        console.log('[resolve] yt-search', JSON.stringify(q + suffix), '->', list.length, 'hits');
        for (const x of list) {
          if (x.ytId && !seen.has(x.ytId)) {
            seen.add(x.ytId);
            cands.push(x);
          }
        }
      } catch (e) {
        console.warn('[resolve] yt-search:', e.message);
      }
      if (cands.length >= 6) break;
    }
  }
  if (expected > 0) {
    cands.sort((a, b) => Math.abs((a.duration || 0) - expected) - Math.abs((b.duration || 0) - expected));
  }
  for (const c of cands.slice(0, 4)) {
    try {
      const s = await youtube.stream(c.ytId);
      if (!s || !s.url) continue;
      console.log('[resolve] yt fallback ok:', c.ytId, (c.title || '').slice(0, 60));
      return { engine: 'audio', ...s, url: await wrap(s.url) };
    } catch (e) {
      console.warn('[resolve] yt cand', c.ytId + ':', e.message);
      // Бот-чек: следующие видео откажут точно так же — уходим сразу.
      if (e && e.code === 'ELOGIN') return null;
    }
  }
  return null;
}

/** Поиск на SoundCloud кандидатов с длительностью, близкой к оригиналу. */
async function scSearchPool(q, expected) {
  // Сетевые сбои и rate-limit повторяем: SoundCloud — сейчас единственный
  // живой источник полных треков, терять его из-за одного обрыва нельзя.
  let list = null;
  let lastErr = null;
  for (let i = 0; i < 3 && !list; i++) {
    if (i) await sleep(700 * i);
    try {
      list = await soundcloud.search(q, 10);
    } catch (e) {
      lastErr = e;
      console.warn('[resolve] sc-search (попытка ' + (i + 1) + '):', e.message);
    }
  }
  if (!list) {
    console.warn('[resolve] sc-search:', lastErr ? lastErr.message : 'нет данных');
    return [];
  }
  try {
    const near = (x) =>
      x.scUrl &&
      (expected <= 0 || Math.abs((x.duration || 0) - expected) <= Math.max(15, expected * 0.15));
    const pool = list.filter(near);
    return pool.length ? pool : expected <= 0 ? list.filter((x) => x.scUrl) : [];
  } catch (e) {
    console.warn('[resolve] sc-search:', e.message);
    return [];
  }
}

/** Пробует вытащить полный трек (progressive/HLS) из пула SoundCloud. */
async function scStreamPool(pool, wrap) {
  for (const c of pool.slice(0, 3)) {
    let s = null;
    for (let i = 0; i < 2 && !s; i++) {
      if (i) await sleep(600);
      try {
        s = await soundcloud.stream(c.scUrl);
      } catch (e) {
        console.warn('[resolve] sc cand', c.scUrl + ':', e.message);
      }
    }
    try {
      if (s && s.url) {
        console.log('[resolve] sc fallback ok (progressive):', c.scUrl);
        return { engine: 'audio', ...s };
      }
      if (s && s.hls) {
        console.log('[resolve] sc fallback ok (hls):', c.scUrl);
        return { engine: 'audio', ...s, url: await wrap(s.hls, { hls: true }) };
      }
    } catch (e) {
      console.warn('[resolve] sc wrap', c.scUrl + ':', e.message);
    }
  }
  return null;
}

/**
 * Источник звука для трека. `wrap(url, opts)` — приведение URL к playable
 * (по умолчанию — как есть).
 */
async function resolveStream(track, wrap) {
  wrap = wrap || ((u) => u);
  if (!track) throw new Error('Пустой трек');
  let ytBotCheck = false;
  if (track.ytId) {
    try {
      const s = await youtube.stream(track.ytId);
      return { engine: 'audio', ...s, url: await wrap(s.url) };
    } catch (e) {
      // Бот-чек/недоступно — идём к SoundCloud и поиску полной версии,
      // а не падаем: 30-сек превью лучше, чем ничего, но ищем целиком.
      console.warn('[resolve] ytId stream:', e.message);
      ytBotCheck = !!(e && e.code === 'ELOGIN');
    }
  }
  // Newgrounds: прямая ссылка на mp3 портала — замена не нужна
  if (track.source === 'ng' && track.audio) {
    return { engine: 'audio', url: track.audio, mime: 'audio/mpeg' };
  }
  let scWidget = null;
  if (track.scUrl) {
    const s = await soundcloud.stream(track.scUrl).catch((e) => {
      console.warn('[resolve] soundcloud:', e.message);
      return null;
    });
    if (s && s.url) return { engine: 'audio', ...s };
    if (s && s.hls) {
      console.log('[resolve] soundcloud hls for', track.uid);
      return { engine: 'audio', ...s, url: await wrap(s.hls, { hls: true }) };
    }
    // Только DRM/виджет — сначала пробуем YouTube-версию трека (ниже),
    // полный трек лучше, чем виджет с его ограничениями.
    if (s) scWidget = s;
  }
  // Превью-каталоги (Deezer/Spotify) и SoundCloud без источника — ищем
  // полную версию: YouTube и SoundCloud параллельно, чтобы не упираться
  // в 30-секундный лимит превью.
  const q = [track.artist, track.title].filter(Boolean).join(' ').trim();
  if (q) {
    const dur = track.duration || 0;
    const scPoolP = scSearchPool(q, dur);
    // Бот-чек уже подтверждён — YouTube-поиск бессмысленен, идём сразу
    // к SoundCloud (он сейчас единственный источник полных треков).
    const ytP = ytBotCheck
      ? Promise.resolve(null)
      : ytFullFallback(q, dur, wrap);
    const scP = scPoolP.then((pool) => scStreamPool(pool, wrap));
    // Кто первый нашёл полный трек — тот и выиграл. Если оба не нашли
    // (null) — уйдём к превью ниже.
    const result = await Promise.any([
      ytP.then((r) => r || Promise.reject(new Error('yt none'))),
      scP.then((r) => r || Promise.reject(new Error('sc none'))),
    ]).catch(() => null);
    if (result) return result;
  }
  // Фолбэки не нашли — для SoundCloud остаётся официальный виджет
  if (scWidget) return { engine: 'widget', ...scWidget };
  if (track.audio) {
    console.log('[resolve] using 30s preview (no ytId):', track.uid);
    return { engine: 'audio', url: track.audio, mime: 'audio/mpeg' };
  }
  throw new Error('Для этого трека нет доступного источника звука');
}

module.exports = { resolveStream };
