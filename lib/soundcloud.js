'use strict';

/**
 * SoundCloud: поиск через api-v2, получение потока (progressive mp3)
 * и «популярное». client_id подтягивается из публичных ассетов сайта
 * и кэшируется — он периодически меняется.
 */

const { request, text, json, secsFromText } = require('./util');

const UA_HEADERS = {
  Accept: 'application/json',
  Referer: 'https://soundcloud.com/',
  Origin: 'https://soundcloud.com',
};

let clientId = null;
let clientIdAt = 0;

async function discoverClientId() {
  if (clientId && Date.now() - clientIdAt < 1000 * 60 * 60 * 12) return clientId;
  const home = await text('https://soundcloud.com/', { headers: { Accept: 'text/html' } });
  const assets = [...new Set((home.match(/https:\/\/a-v2\.sndcdn\.com\/assets\/[0-9]+-[a-z0-9]+\.js/g) || []))].slice(0, 14);
  for (const url of assets) {
    try {
      const src = await text(url, { headers: { Accept: 'text/javascript' } });
      const m = src.match(/client_id[=:"]{1,4}"?([a-zA-Z0-9]{20,40})/);
      if (m) {
        clientId = m[1];
        clientIdAt = Date.now();
        return clientId;
      }
    } catch {}
  }
  throw new Error('SoundCloud: не удалось получить client_id');
}

async function api(pathname, params = {}) {
  const cid = await discoverClientId();
  const url = new URL('https://api-v2.soundcloud.com' + pathname);
  for (const [k, v] of Object.entries(params)) if (v != null) url.searchParams.set(k, v);
  url.searchParams.set('client_id', cid);
  return json(url.toString(), { headers: UA_HEADERS, timeout: 20000 });
}

function toTrack(t) {
  if (!t || !t.permalink_url) return null;
  const art = t.artwork_url || (t.avatar_url ? null : null) || t.user?.avatar_url;
  return {
    uid: `soundcloud:${t.id}`,
    id: String(t.id),
    source: 'soundcloud',
    title: String(t.title || '').replace(/&quot;/g, '"').replace(/&amp;/g, '&'),
    artist: String((t.user && t.user.username) || 'SoundCloud'),
    album: '',
    duration: Math.round((t.duration || 0) / 1000),
    art: art ? String(art).replace('-large.', '-t500x500.') : null,
    audio: null,
    ytId: null,
    scUrl: String(t.permalink_url),
    link: String(t.permalink_url),
    preview: false,
    plays: t.playback_count || 0,
  };
}

async function search(query, limit = 20) {
  const data = await api('/search/tracks', { q: query, limit, linked_partitioning: '1' });
  const list = Array.isArray(data.collection) ? data.collection : Array.isArray(data) ? data : [];
  return list.map(toTrack).filter(Boolean).slice(0, limit);
}

/**
 * Источник звука трека SoundCloud.
 *
 * Возвращает один из вариантов:
 *  - { url }        — progressive mp3 (играет <audio> напрямую);
 *  - { hls }        — URL HLS-манифеста (в чартах почти всё HLS-only);
 *                     прокси main.js скачивает init+сегменты и склеивает;
 *  - { widget:true }— совсем нет источника, играем через оф. виджет.
 */
async function stream(permalinkUrl) {
  const cid = await discoverClientId();
  const url = new URL('https://api-v2.soundcloud.com/resolve');
  url.searchParams.set('url', permalinkUrl);
  url.searchParams.set('client_id', cid);
  const track = await json(url.toString(), { headers: UA_HEADERS });
  const transcodings = track?.media?.transcodings || [];
  const duration = Math.round((track.duration || 0) / 1000);
  const progressive = transcodings.find((t) => t.format?.protocol === 'progressive');
  let previewUrl = null;
  if (progressive) {
    const res = await json(`${progressive.url}?client_id=${cid}`, { headers: UA_HEADERS });
    // progressive иногда ведёт на 30-секундное превью — тогда не считаем
    // его полным потоком и пробуем HLS (полный трек) ниже
    if (res && res.url && !/\/preview\//.test(res.url)) {
      return { url: res.url, mime: 'audio/mpeg', duration };
    }
    if (res && res.url) previewUrl = res.url;
  }
  // HLS-only треки: отдаём URL манифеста — полный трек по сегментам
  const hls = transcodings.find((t) => t.format?.protocol === 'hls');
  if (hls) {
    try {
      const res = await json(`${hls.url}?client_id=${cid}`, { headers: UA_HEADERS });
      if (res && res.url) {
        return { hls: res.url, mime: 'audio/mp4', duration };
      }
    } catch (e) {
      console.warn('[soundcloud] hls resolve:', e.message);
    }
  }
  // совсем без источника — 30-сек превью, если оно есть, иначе виджет
  if (previewUrl) return { url: previewUrl, mime: 'audio/mpeg', duration, preview: true };
  return { url: null, widget: true, duration };
}

/** Топ-чарты SoundCloud (с запасным вариантом через поиск) */
async function popular(limit = 20) {
  const variants = [
    ['/charts', { kind: 'top', genre: 'soundcloud:genres:all-music', limit }],
    ['/charts', { kind: 'top', genre: 'soundcloud:genres:all', limit }],
    ['/charts', { kind: 'top', region: 'default', limit }],
  ];
  for (const [p, params] of variants) {
    try {
      const data = await api(p, params);
      const list = Array.isArray(data.collection) ? data.collection : [];
      const tracks = list.map(toTrack).filter(Boolean);
      if (tracks.length) return tracks.slice(0, limit);
    } catch {}
  }
  // запасной вариант: треки по запросам из чарта
  const fallback = [];
  for (const q of ['top songs 2026', 'hit mix', 'viral hits']) {
    try {
      fallback.push(...(await search(q, 8)));
    } catch {}
    if (fallback.length >= limit) break;
  }
  return fallback.slice(0, limit);
}

module.exports = { search, stream, popular };
