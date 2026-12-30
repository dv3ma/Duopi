'use strict';

/**
 * Источник «Newgrounds» — аудиопортал Newgrounds.
 *
 * Поиск:  www.newgrounds.com/search/conduct/audio?q=… — HTML-список
 *         (id, название, автор, длительность, обложка).
 * Популярное: www.newgrounds.com/audio/ — главная страница портала,
 *         те же строки (item-audiosubmission) — секция для ленты.
 * Звук:   www.newgrounds.com/audio/load/<id>/<type> — JSON со ссылкой
 *         на audio.ngfiles.com/….mp3 (прямой mp3 с Range → перемотка).
 *         Требует заголовок X-Requested-With: XMLHttpRequest.
 *
 * С 2026 года NG закрыт NG Guard (страница-челлендж вместо 403-заглушки):
 * все запросы идут через ngFetch() из ./guard — он решает PoW-челлендж
 * при первом 403 и повторяет запрос (окно чистки ~180 c).
 */

const { ngFetch } = require('./guard');

const BASE = 'https://www.newgrounds.com';

const HEADERS = {
  'Accept-Language': 'en-US,en;q=0.9',
  Referer: BASE + '/audio/',
};

/** HTML-сущности в атрибутах/тегах страницы → обычный текст */
function decodeEnt(s) {
  return String(s || '')
    .replace(/&#039;|&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&hellip;/g, '…')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));
}

/** убрать теги (сервер оборачивает совпадения в <mark class="search-highlight">) */
function stripTags(s) {
  return String(s || '').replace(/<[^>]+>/g, '');
}

/** HTML-страница со строками треков → кандидаты без ссылки на звук
 *  (ссылку даёт /audio/load, см. enrich). */
function parseRows(html, limit) {
  const out = [];
  const seen = new Set();
  // каждая строка выдачи живёт в своём <li> (на главной — с атрибутами
  // вида <li data-hub-id=…>, в поиске — голое <li>) и содержит
  // item-audiosubmission
  for (const ch of html.split(/<li[\s>]/)) {
    if (!ch.includes('item-audiosubmission')) continue;
    const m = ch.match(/\/audio\/listen\/(\d+)/);
    if (!m || seen.has(m[1])) continue;
    const id = m[1];

    const titleM = ch.match(/<h4>([\s\S]*?)<\/h4>/) || ch.match(/title="([^"]*)"/);
    const title = decodeEnt(stripTags(titleM && titleM[1])).trim();
    if (!title) continue;

    const artistM = ch.match(/detail-title[\s\S]*?<strong>([\s\S]*?)<\/strong>/);
    const durM = ch.match(/data-audio-duration="(\d+)"/);
    const typeM = ch.match(/data-audio-type="(\d+)"/);
    const artM = ch.match(/src="(https:\/\/aicon\.ngfiles\.com[^"]+)"/);

    seen.add(id);
    out.push({
      id,
      type: (typeM && typeM[1]) || '3',
      title,
      artist: decodeEnt(stripTags(artistM && artistM[1])).trim(),
      duration: durM ? +durM[1] : 0,
      art: artM ? artM[1] : '',
    });
    if (out.length >= limit) break;
  }
  return out;
}

/** Страница портала → строки треков (проходит через обход NG Guard) */
async function getRows(url, limit) {
  const t0 = Date.now();
  const r = await ngFetch(url, { headers: HEADERS, timeout: 30000 });
  if (process.env.DUOPI_DEBUG) {
    console.log('[ng] getRows', r.status, Date.now() - t0 + 'ms', url.slice(30, 95));
  }
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return parseRows(await r.text(), limit);
}

async function searchPage(query, limit) {
  // форма поиска на NG: GET с полями c=3 (тип контента — аудио) и terms;
  // старый параметр q сервер игнорирует (terms остаётся пустым — выдача
  // тогда одинаковая для любого запроса). На странице 20 строк — для
  // больших списков (профиль артиста) добираем вторую страницу.
  const base = `${BASE}/search/conduct/audio?c=3&terms=${encodeURIComponent(query)}`;
  const rows = await getRows(base, Math.min(limit, 20));
  if (process.env.DUOPI_DEBUG) console.log('[ng] page1 rows ' + rows.length);
  if (rows.length < limit) {
    const more = await getRows(`${base}&page=2`, limit - rows.length).catch((e) => (process.env.DUOPI_DEBUG && console.log('[ng] page2 fail', e.message), []));
    if (process.env.DUOPI_DEBUG) console.log('[ng] page2 rows ' + more.length);
    const seen = new Set(rows.map((r) => r.id));
    for (const r of more) {
      if (!seen.has(r.id)) {
        seen.add(r.id);
        rows.push(r);
      }
    }
  }
  return rows;
}

/** Главная страница аудиопортала — «горячее» для ленты */
async function popularPage(limit) {
  return getRows(`${BASE}/audio/`, limit);
}

/** /audio/load/<id>/<type> → { url, duration, art, title, artist } */
async function loadInfo(item) {
  const url = `${BASE}/audio/load/${item.id}/${item.type}`;
  const headers = {
    ...HEADERS,
    'X-Requested-With': 'XMLHttpRequest',
    Accept: 'application/json',
  };
  // один повтор: при пачечной загрузке NG иногда рвёт отдельные запросы
  // (лимит/сеть) — из-за этого профиль терял треки
  let data = null;
  for (let i = 0; i < 2; i++) {
    const r = await ngFetch(url, { headers, timeout: 15000 }).catch(() => null);
    if (r && r.ok) {
      data = await r.json().catch(() => null);
      break;
    }
    await new Promise((res) => setTimeout(res, 700));
  }
  if (!data) return null;
  const src = Array.isArray(data.sources) && data.sources[0] && data.sources[0].src;
  if (!src) return null;

  // обложка: своя с страницы поиска, иначе иконка трека с /audio/load
  // (стандартная иконка портала содержит id чужого трека — её не берём)
  let art = item.art || '';
  const icon = (data && data.icon_url) || '';
  if (!art && icon && icon.includes(item.id)) art = icon;

  return {
    url: src,
    duration: data.duration || item.duration || 0,
    art,
    title: item.title || data.title || '',
    artist: item.artist || data.author || '',
  };
}

function mapTrack(item, info) {
  return {
    uid: 'ng:' + item.id,
    id: item.id,
    source: 'ng',
    title: info.title,
    artist: info.artist,
    album: '',
    duration: info.duration || 0,
    art: info.art || '',
    audio: info.url,
    ytId: null,
    scUrl: null,
    link: `${BASE}/audio/listen/${item.id}`,
    preview: false,
    origin: 'Newgrounds',
  };
}

/** Строки → треки: /audio/load даёт прямую ссылку; без ссылки — отбрасываем.
 *  Пачками по 8 — сотни параллельных /audio/load не спамим. */
async function enrich(items) {
  const out = [];
  for (let i = 0; i < items.length; i += 8) {
    const chunk = items.slice(i, i + 8);
    const infos = await Promise.all(chunk.map((it) => loadInfo(it).catch((e) => (process.env.DUOPI_DEBUG && console.log('[ng] load fail', it.id, e.message), null))));
    chunk.forEach((it, j) => {
      if (infos[j]) out.push(mapTrack(it, infos[j]));
    });
    if (process.env.DUOPI_DEBUG) console.log('[ng] chunk done ' + out.length + '/' + items.length + ' ' + new Date().toISOString().slice(11, 23));
  }
  if (process.env.DUOPI_DEBUG) console.log('[ng] enrich ' + out.length + '/' + items.length);
  return out;
}

/**
 * Поиск по аудиопорталу Newgrounds.
 * Страница поиска даёт метаданные, /audio/load — прямую ссылку на mp3;
 * треки без ссылки отбрасываются (не играют).
 */
async function search(query, limit = 20) {
  const items = await searchPage(query, Math.min(limit, 40));
  return enrich(items);
}

/** Популярное с главной страницы портала — для секции ленты (на ней 30 строк) */
async function popular(limit = 20) {
  const items = await popularPage(Math.min(limit, 30));
  return enrich(items);
}

/** Жив ли сервис (для services:check): главная отдаётся без Guard-страницы */
async function ping() {
  const t0 = Date.now();
  try {
    const r = await ngFetch(`${BASE}/audio/`, { headers: HEADERS, timeout: 30000 });
    return { ok: r.ok, ms: Date.now() - t0, status: r.status };
  } catch (e) {
    return { ok: false, ms: Date.now() - t0, status: 0, error: e.message || String(e) };
  }
}

module.exports = { search, popular, ping };
