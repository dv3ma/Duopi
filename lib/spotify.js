'use strict';

/**
 * Источник Spotify.
 *
 * 1. Пробуем официальный Spotify Web API с временным токеном,
 *    который публично отдаёт страница плеера (open.spotify.com).
 * 2. Если квота API недоступна — используем общий коммерческий каталог
 *    (Deezer) и привязываем каждому треку реальную ссылку Spotify
 *    через ISRC: https://open.spotify.com/search/<ISRC> — такой поиск
 *    находит точную запись. Звук поднимается с YouTube (полные треки).
 */

const { request, json } = require('./util');
const web = require('./web');

let token = null;
let tokenAt = 0;
let apiDisabledUntil = 0;
let consecutiveFails = 0;

const SPOTIFY_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

async function fetchToken() {
  if (token && Date.now() - tokenAt < 1000 * 60 * 20) return token;
  const res = await request('https://open.spotify.com/embed/track/0eGsygTp906u18L0Oimnem', {
    headers: { 'User-Agent': SPOTIFY_UA, Accept: 'text/html' },
    timeout: 15000,
  });
  const html = await res.text();
  const m = html.match(/"accessToken":"([^"]+)"/);
  if (!m) throw new Error('Spotify: токен не найден');
  token = m[1];
  tokenAt = Date.now();
  return token;
}

function spotifyUrlFor(t) {
  if (t.link && String(t.link).includes('spotify.com')) return t.link;
  if (t.isrc) return `https://open.spotify.com/search/${t.isrc}`;
  return `https://open.spotify.com/search/${encodeURIComponent(t.title + ' ' + t.artist)}`;
}

async function officialSearch(query, limit) {
  if (Date.now() < apiDisabledUntil) throw new Error('Spotify API отключён временно');
  const tok = await fetchToken();
  const url =
    'https://api.spotify.com/v1/search?type=track&limit=' +
    limit +
    '&q=' +
    encodeURIComponent(query);
  const r = await request(url, {
    headers: { Authorization: 'Bearer ' + tok, 'User-Agent': SPOTIFY_UA, Accept: 'application/json' },
    timeout: 15000,
  });
  if (!r.ok) {
    consecutiveFails++;
    if (consecutiveFails >= 2) {
      apiDisabledUntil = Date.now() + 1000 * 60 * 30;
      consecutiveFails = 0;
    }
    throw new Error('Spotify API HTTP ' + r.status);
  }
  consecutiveFails = 0;
  const data = await r.json();
  return (data.tracks?.items || [])
    .filter(Boolean)
    .map((t) => ({
      uid: `spotify:${t.id}`,
      id: t.id,
      source: 'spotify',
      title: t.name || '',
      artist: (t.artists || []).map((a) => a.name).join(', '),
      album: t.album?.name || '',
      duration: Math.round((t.duration_ms || 0) / 1000),
      art: t.album?.images?.[0]?.url || null,
      audio: t.preview_url || null,
      ytId: null,
      scUrl: null,
      link: t.external_urls?.spotify || spotifyUrlFor({ title: t.name }),
      preview: !!t.preview_url,
      origin: 'Spotify',
    }));
}

/** Каталог-фолбэк: те же записи + ссылка Spotify по ISRC */
async function catalogSearch(query, limit) {
  const list = await web.search(query, limit);
  return list.map((t) => ({
    ...t,
    uid: 'spotify:' + t.uid,
    source: 'spotify',
    link: spotifyUrlFor(t),
    origin: 'Spotify',
  }));
}

async function search(query, limit = 20) {
  try {
    const res = await officialSearch(query, limit);
    if (res.length) return res;
    return catalogSearch(query, limit);
  } catch (e) {
    return catalogSearch(query, limit);
  }
}

async function status() {
  try {
    await fetchToken();
    return { ok: Date.now() >= apiDisabledUntil };
  } catch {
    return { ok: false };
  }
}

module.exports = { search, status };
