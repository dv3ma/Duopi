'use strict';

/**
 * Лента рекомендаций: несколько независимых секций.
 * Каждый источник оборачивается в try/catch — если один упал,
 * лента всё равно отрисуется.
 *
 * Персонализация: секции «что слушают/тренды/релизы» собираются вокруг
 * того, что пользователь лайкает (избранное + лайки Telegram + история).
 * Если лайков пока нет — секции откатываются на общий популярный чарт.
 * История прослушиваний в ленту не попадает (она живёт в боковой панели).
 */

const youtube = require('./youtube');
const soundcloud = require('./soundcloud');
const spotify = require('./spotify');
const web = require('./web');
const newgrounds = require('./newgrounds');

async function section(id, title, icon, fn, extra = {}) {
  try {
    const items = await fn();
    if (!items || !items.length) return null;
    return { id, title, icon, items, ...extra };
  } catch (e) {
    console.warn(`[feed] ${id}:`, e.message);
    return null;
  }
}

/** Дедупликация по uid */
function dedupe(lists) {
  const seen = new Set();
  const out = [];
  for (const list of lists) {
    for (const t of list || []) {
      if (t && t.uid && !seen.has(t.uid)) {
        seen.add(t.uid);
        out.push(t);
      }
    }
  }
  return out;
}

/**
 * Чередует треки по исполнителям: не блоками «10 подряд одного артиста»,
 * а по одному от каждого — в секции всегда несколько исполнителей сразу.
 */
function interleave(lists) {
  const rows = (lists || []).filter(Array.isArray).map((a) => a.slice()).filter((a) => a.length);
  const out = [];
  let i = 0;
  while (rows.some((a) => a.length)) {
    const row = rows[i++ % rows.length];
    if (row.length) out.push(row.shift());
  }
  return out;
}

/** Рейтинг артистов по лайкам (избранное, лайки TG) и истории */
function tasteArtists(settings, limit = 4) {
  const score = new Map();
  const name = new Map();
  const bump = (t, w) => {
    if (!t || !t.artist) return;
    const k = String(t.artist).trim().toLowerCase();
    score.set(k, (score.get(k) || 0) + w);
    if (!name.get(k)) name.set(k, String(t.artist).trim());
  };
  const likes = Object.values(settings?.likes || {}).flat();
  (settings?.favorites || []).forEach((t) => bump(t, 5));
  likes.forEach((t) => bump(t, 4));
  (settings?.history || []).slice(0, 40).forEach((t, i) => bump(t, i < 8 ? 3 : 1));
  return [...score.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([k]) => name.get(k))
    .filter(Boolean);
}

/**
 * Секция по вкусу: треки любимых артистов из нужного источника;
 * при нехватке данных — общий популярный фолбэк.
 */
async function byTaste(artists, fetchArtist, fallback, { perArtist = 8, minCount = 6 } = {}) {
  if (artists.length) {
    try {
      const lists = await Promise.all(
        artists.map((a) => fetchArtist(a).catch(() => []))
      );
      // чередуем по исполнителям: один артист не занимает секцию целиком
      const out = dedupe([interleave(lists)]);
      if (out.length >= minCount) return out;
      const rest = await fallback().catch(() => []);
      return dedupe([out, rest]);
    } catch (e) {
      console.warn('[feed] byTaste:', e.message);
    }
  }
  return fallback().catch(() => []);
}

/** Персональные рекомендации по локальной истории прослушиваний */
async function forYou(history, limit = 16) {
  const seen = new Set();
  const artists = [];
  for (const t of history.slice(0, 12)) {
    if (t.artist && !artists.includes(t.artist)) artists.push(t.artist);
  }
  // собираем похожее на каждого исполнителя, а в ленту отдаём
  // вперемешку — не блоками по одному артисту
  const rows = [];
  for (const artist of artists.slice(0, 3)) {
    try {
      rows.push((await web.similarTo(artist, 8)) || []);
    } catch {
      rows.push([]);
    }
  }
  const out = [];
  for (const t of interleave(rows)) {
    if (seen.has(t.uid)) continue;
    seen.add(t.uid);
    out.push(t);
    if (out.length >= limit) break;
  }
  // добавляем немного «вторичных» рекомендаций с YouTube
  if (out.length < limit && artists[0]) {
    try {
      const list = await youtube.search(artists[0], limit - out.length);
      for (const t of list) {
        if (seen.has(t.uid)) continue;
        seen.add(t.uid);
        out.push(t);
      }
    } catch {}
  }
  return out.slice(0, limit);
}

async function get(settings) {
  const sources = settings?.sources || {};
  const history = settings?.history || [];
  const artists = tasteArtists(settings, 4);
  const hasTaste = artists.length > 0;

  const tasks = [];

  // 2. Spotify: любимые артисты пользователя, иначе — общий чарт
  if (sources.spotify !== false) {
    tasks.push(
      section('sp', hasTaste ? 'Любимое в Spotify' : 'Сейчас слушают в Spotify', 'music_note', () =>
        byTaste(
          artists,
          (a) => spotify.search(a, 10),
          async () => (await web.charts(12)).map((t) => ({ ...t, source: 'spotify', origin: 'Spotify' }))
        )
      )
    );
  }

  // 3. SoundCloud: треки любимых артистов, иначе — тренд
  if (sources.soundcloud !== false) {
    tasks.push(
      section('sc', hasTaste ? 'Любимое на SoundCloud' : 'В тренде на SoundCloud', 'graphic_eq', () =>
        byTaste(artists, (a) => soundcloud.search(a, 10), () => soundcloud.popular(20))
      )
    );
  }

  // 4. Свежие релизы любимых артистов, иначе — общий чарт релизов
  if (sources.web !== false) {
    tasks.push(
      section('new', hasTaste ? 'Свежие релизы любимых' : 'Свежие релизы', 'new_releases', () =>
        byTaste(
          artists,
          (a) => web.releasesOf(a, 6),
          () => web.newReleases(18),
          { perArtist: 6, minCount: 4 }
        )
      )
    );
  }

  // 5. Рекомендации YouTube убраны с главной по запросу

  // 5б. Newgrounds — «горячее» с главной страницы аудиопортала.
  //     Первый запрос может ждать решатель NG Guard (~10–25 c) —
  //     секция идёт с таймаутом и появится на следующем обновлении ленты,
  //     если не успела.
  if (sources.ng !== false) {
    tasks.push(
      section('ng', 'Популярное на Newgrounds', 'electric_bolt', () =>
        Promise.race([
          // .catch — чтобы отклонение после таймаута не стало unhandled
          newgrounds.popular(20).catch(() => null),
          new Promise((resolve) => setTimeout(() => resolve(null), 30000)),
        ])
      )
    );
  }

  // 6. «Для вас» — по истории; сама история здесь не показывается
  if (history.length) {
    tasks.push(section('foryou', 'Для вас', 'favorite', () => forYou(history), { personalized: true }));
  }

  const results = await Promise.all(tasks);
  return results.filter(Boolean);
}

module.exports = { get, forYou, tasteArtists };
