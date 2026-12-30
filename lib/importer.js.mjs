'use strict';

/**
 * Импорт треков с площадок по ссылке (без ключей API).
 *
 *   • Spotify — embed-страница отдаёт готовый JSON со списком треков
 *     (title/subtitle/duration + 30-сек превью-аудио). Запрос идёт из
 *     main-процесса, поэтому CORS не мешает.
 *   • Deezer — открытый API: плейлист/альбом/трек.
 *
 * Возвращает { title, cover, source, tracks } — треки в формате приложения.
 */

const { json, resizeArt } = require('./util');
const web = require('./web');

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36';

async function fetchText(url) {
  const res = await fetch(url, { headers: { 'user-agent': UA, accept: 'text/html' } });
  if (!res.ok) throw new Error('Сервис не ответил (HTTP ' + res.status + ')');
  return res.text();
}

/* ───────────── Spotify ───────────── */

function spotifyId(url) {
  const m = String(url).match(
    /open\.spotify\.com\/(?:intl-[a-z-]+\/)?(playlist|album|track|artist)\/([A-Za-z0-9]+)/
  );
  return m ? { type: m[1], id: m[2] } : null;
}

async function spotify(url) {
  const ref = spotifyId(url);
  if (!ref) throw new Error('Это не ссылка Spotify (нужен плейлист/альбом/трек)');
  const html = await fetchText(`https://open.spotify.com/embed/${ref.type}/${ref.id}`);
  const jm = html.match(/<script[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/);
  if (!jm) throw new Error('Не удалось прочитать страницу Spotify');
  const data = JSON.parse(jm[1]);
  const entity = data?.props?.pageProps?.state?.data?.entity;
  const list = Array.isArray(entity?.trackList) ? entity.trackList : [];
  if (!list.length) throw new Error('На странице Spotify нет треков');

  const sources = entity?.coverArt?.sources || [];
  const cover = (sources[sources.length - 1] || sources[0] || {}).url || '';

  const tracks = list
    .filter((t) => t && (t.title || t.uri))
    .map((t) => {
      const tid = String(t.uri || '').split(':').pop() || t.uid || '';
      const preview = t.audioPreview && t.audioPreview.url ? t.audioPreview.url : null;
      return {
        uid: `import:spotify:${tid}`,
        id: tid,
        source: 'web',
        title: String(t.title || '').trim(),
        artist: String(t.subtitle || '').trim(),
        album: '',
        duration: Math.round((t.duration || 0) / 1000),
        art: cover ? resizeArt(cover, 600) : null,
        audio: preview,
        ytId: null,
        scUrl: null,
        link: tid ? `https://open.spotify.com/track/${tid}` : null,
        preview: !!preview,
        origin: 'Spotify',
        imported: true,
      };
    })
    .filter((t) => t.title && t.artist);

  return {
    title: String(entity?.title || entity?.name || 'Spotify'),
    cover,
    source: 'Spotify',
    tracks,
  };
}

/* ───────────── Deezer ───────────── */

function deezerRef(url) {
  const m = String(url).match(
    /(?:deezer\.com|deezer\.link)\/(?:[a-z]{2}\/)?(playlist|album|track)\/(?:en\/)?(\d+)/
  );
  if (m) return { type: m[1], id: m[2] };
  const s = String(url).match(/deezer\.com\/.*\/(\d+)/);
  return s ? { type: 'track', id: s[1] } : null;
}

async function deezer(url) {
  const ref = deezerRef(url);
  if (!ref) throw new Error('Это не ссылка Deezer (нужен плейлист/альбом/трек)');

  let list = [];
  let title = 'Deezer';
  let cover = '';

  if (ref.type === 'playlist') {
    const pl = await json(`https://api.deezer.com/playlist/${ref.id}`, { timeout: 20000 });
    title = pl.title || 'Deezer';
    cover = pl.picture_xl || pl.picture_big || '';
    list = (pl.tracks && pl.tracks.data) || [];
  } else if (ref.type === 'album') {
    const al = await json(`https://api.deezer.com/album/${ref.id}`, { timeout: 20000 });
    title = al.title || 'Deezer';
    cover = al.cover_xl || al.cover_big || '';
    list = (await json(`https://api.deezer.com/album/${ref.id}/tracks?limit=100`, { timeout: 20000 }))?.data || [];
    list = list.map((t) => ({ ...t, album: { title: al.title, cover_xl: cover } }));
  } else {
    const t = await json(`https://api.deezer.com/track/${ref.id}`, { timeout: 20000 });
    if (!t || !t.id) throw new Error('Трек Deezer не найден');
    title = (t.album && t.album.title) || t.title || 'Deezer';
    cover = (t.album && (t.album.cover_xl || t.album.cover_big)) || '';
    list = [t];
  }

  const tracks = list
    .filter((t) => t && t.id && t.preview)
    .map((t) => ({ ...web.mapDeezerTrack(t), imported: true }));

  return { title, cover, source: 'Deezer', tracks };
}

/* ───────────── Роутер ───────────── */

async function parse(url) {
  const u = String(url || '').trim();
  if (!u) throw new Error('Пустая ссылка');
  if (/spotify\.com/.test(u)) return spotify(u);
  if (/deezer\.com|deezer\.link/.test(u)) return deezer(u);
  throw new Error('Поддерживаются ссылки Spotify и Deezer');
}

module.exports = { parse, spotify, deezer };
