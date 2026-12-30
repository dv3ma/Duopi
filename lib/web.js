'use strict';

/**
 * Источник «Веб»: каталог Deezer.
 * Превью Deezer — 30 секунд; при воспроизведении приложение само
 * поднимает полную версию трека с YouTube (см. resolveStream в main.js).
 * iTunes не используется.
 */

const { json, resizeArt } = require('./util');

/** запрос с повтором: Deezer через прокси бывает рвётся/таймаутится */
async function retryJson(url, opts = {}, tries = 2) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      return await json(url, opts);
    } catch (e) {
      lastErr = e;
      if (i < tries - 1) await new Promise((r) => setTimeout(r, 400 * (i + 1)));
    }
  }
  throw lastErr;
}

function mapDeezerTrack(r, extra = {}) {
  return {
    uid: `web:deezer:${r.id}`,
    id: String(r.id),
    source: 'web',
    title: r.title_short || r.title || '',
    artist: (r.artist && r.artist.name) || '',
    album: (r.album && r.album.title) || '',
    duration: r.duration || 0,
    art: resizeArt(
      (r.album && (r.album.cover_xl || r.album.cover_big || r.album.cover)) ||
        (r.md5_image
          ? `https://e-cdns-images.dzcdn.net/images/cover/${r.md5_image}/600x600-000000-80-0-0.jpg`
          : null),
      600
    ),
    audio: r.preview || null,
    ytId: null,
    scUrl: null,
    link: r.link || null,
    preview: !!r.preview,
    isrc: r.isrc || null,
    origin: 'Deezer',
    ...extra,
  };
}

async function deezer(query, limit = 20) {
  const url = 'https://api.deezer.com/search?q=' + encodeURIComponent(query) + '&limit=' + limit;
  const data = await json(url, { timeout: 15000 });
  return (data.data || []).filter((r) => r.preview).map((r) => mapDeezerTrack(r));
}

async function search(query, limit = 20) {
  return deezer(query, limit);
}

/**
 * Поиск исполнителей — карточки профилей в выдаче.
 * Возвращает только имя/обложку: страница профиля подтягивает треки сама.
 */
async function searchArtists(query, limit = 6) {
  if (!query) return [];
  const data = await retryJson(
    'https://api.deezer.com/search/artist?q=' + encodeURIComponent(query) + '&limit=' + limit,
    { timeout: 15000 },
    3
  );
  const seen = new Set();
  return (data.data || [])
    .filter((a) => a && a.id && a.name)
    .filter((a) => {
      const k = String(a.name).trim().toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .map((a) => ({
      id: a.id,
      name: a.name,
      picture: a.picture_medium || a.picture_big || a.picture_small || null,
      fans: a.nb_fan || 0,
    }));
}

/** Чарт Deezer — «Популярное сейчас» */
async function charts(limit = 24) {
  const data = await json('https://api.deezer.com/chart?limit=' + limit, { timeout: 15000 });
  const list = data?.tracks?.data || [];
  return list.filter((r) => r.preview).map((r) => mapDeezerTrack(r)).slice(0, limit);
}

/**
 * Свежие релизы: альбомы из чарта Deezer + первый трек каждого альбома.
 * iTunes RSS больше не используется.
 */
async function newReleases(limit = 18) {
  const data = await json('https://api.deezer.com/chart/0/albums?limit=' + limit, { timeout: 15000 });
  const albums = (data.data || []).slice(0, limit);
  const tracks = await Promise.all(
    albums.map(async (a, i) => {
      try {
        const t = await json(`https://api.deezer.com/album/${a.id}/tracks?limit=1`, { timeout: 12000 });
        const r = t?.data?.[0];
        if (!r || !r.preview) return null;
        r.album = { title: a.title, cover_xl: a.cover_xl || a.cover_big || a.cover || null };
        return mapDeezerTrack(r, { rank: i + 1, album: a.title });
      } catch {
        return null;
      }
    })
  );
  return tracks.filter(Boolean).slice(0, limit);
}

/** Похожее: берём артистов из истории и ищем их треки */
async function similarTo(artist, limit = 12) {
  if (!artist) return [];
  return search(artist, limit);
}

/** Артисты-соседи (тот же стиль/жанр) через Deezer related */
async function relatedArtists(name, limit = 5) {
  if (!name) return [];
  const s = await json('https://api.deezer.com/search/artist?q=' + encodeURIComponent(name) + '&limit=1', {
    timeout: 12000,
  });
  const a = (s.data || [])[0];
  if (!a || !a.id) return [];
  const rel = await json(`https://api.deezer.com/artist/${a.id}/related?limit=${limit}`, {
    timeout: 12000,
  });
  return (rel.data || []).map((x) => x && x.name).filter(Boolean);
}

/**
 * Треки, похожие по стилю на артиста: топ соседей по жанру.
 * Важно для микса — даёт не только тех же исполнителей.
 */
async function similarTracks(name, perArtist = 5, artists = 4) {
  let names = [];
  try {
    names = await relatedArtists(name, artists);
  } catch (e) {
    console.warn('[web] related:', e.message);
    return [];
  }
  const lists = await Promise.all(
    names.map(async (n) => {
      try {
        const info = await artistInfo(n, perArtist);
        return (info && info.tracks) || [];
      } catch {
        return [];
      }
    })
  );
  const seen = new Set();
  const out = [];
  for (const t of lists.flat()) {
    if (t && t.uid && !seen.has(t.uid)) {
      seen.add(t.uid);
      out.push(t);
    }
  }
  return out;
}

/** Свежие релизы артиста: альбомы из поиска Deezer, сортировка по дате */
async function releasesOf(artist, limit = 6) {
  if (!artist) return [];
  const data = await json(
    'https://api.deezer.com/search/album?q=' + encodeURIComponent(artist) + '&limit=' + limit * 2,
    { timeout: 15000 }
  );
  const albums = (data.data || [])
    .filter((a) => a && a.id && a.title)
    .sort((a, b) => String(b.release_date || '').localeCompare(String(a.release_date || '')))
    .slice(0, limit);
  const tracks = await Promise.all(
    albums.map(async (a) => {
      try {
        const t = await json(`https://api.deezer.com/album/${a.id}/tracks?limit=1`, { timeout: 12000 });
        const r = t?.data?.[0];
        if (!r || !r.preview) return null;
        r.album = { title: a.title, cover_xl: a.cover_xl || a.cover_big || a.cover || null };
        return mapDeezerTrack(r, { album: a.title });
      } catch {
        return null;
      }
    })
  );
  return tracks.filter(Boolean);
}

/**
 * Карточка артиста: фото из каталога + популярные треки.
 * Дедуп по «названию + артист» — список стабильный, без повторов.
 *
 * Если Deezer не знает артиста (много NG-исполнителей) или не отдаёт
 * треков с превью — профиль добирает треки поиском по Newgrounds,
 * чтобы страница не была пустой.
 */
async function artistInfo(name, limit = 40) {
  if (!name) return null;
  if (process.env.DUOPI_DEBUG) console.log('[artist] start "' + name + '" ' + new Date().toISOString().slice(11, 23));
  let artist = null;
  try {
    const s = await retryJson(
      'https://api.deezer.com/search/artist?q=' + encodeURIComponent(name) + '&limit=6',
      { timeout: 15000 },
      3
    );
    const list = (s.data || []).filter((a) => a && a.id);
    const wanted = String(name).trim().toLowerCase();
    artist = list.find((a) => String(a.name || '').trim().toLowerCase() === wanted) || list[0];
  } catch (e) {
    artist = null; // Deezer недоступен — попробуем только NG
  }

  let info = null;
  if (artist) {
    try {
      // Deezer отдаёт до 100 треков топа — берём с запасом под наш limit
      const top = await retryJson(
        `https://api.deezer.com/artist/${artist.id}/top?limit=${Math.min(limit * 2, 100)}`,
        { timeout: 15000 }
      );
      const seen = new Set();
      const tracks = (top.data || [])
        .filter((r) => r && r.preview)
        .map((r) => mapDeezerTrack(r))
        .filter((t) => {
          const k = (t.title + '|' + t.artist).toLowerCase();
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        })
        .slice(0, limit);
      info = {
        id: artist.id,
        name: artist.name,
        picture: artist.picture_xl || artist.picture_big || artist.picture_medium || null,
        tracks,
      };
    } catch (e) {
      info = null;
    }
  }

  if (info && info.tracks.length) return info;
  if (process.env.DUOPI_DEBUG) console.log('[artist] deezer done, tracks=' + (info ? info.tracks.length : 'null') + ' ' + new Date().toISOString().slice(11, 23));
  return artistInfoNg(name, limit, info);
}

/** Фолбэк профиля: треки исполнителя с Newgrounds (по имени артиста) */
async function artistInfoNg(name, limit, deezerInfo) {
  let tracks = [];
  try {
    const ng = require('./newgrounds');
    const wanted = String(name).trim().toLowerCase();
    const list = await ng.search(name, limit); // до 40: две страницы выдачи NG
    if (process.env.DUOPI_DEBUG) console.log('[artist-ng] search ' + list.length);
    tracks = list
      .filter((t) => {
        const a = String(t.artist || '').trim().toLowerCase();
        return a && (a === wanted || a.includes(wanted) || wanted.includes(a));
      })
      .slice(0, limit);
  } catch (e) {
    tracks = [];
  }
  if (!tracks.length) return deezerInfo; // что было — то и отдаём (может, null)
  if (process.env.DUOPI_DEBUG) console.log('[artist-ng] ng fallback tracks ' + tracks.length);

  if (deezerInfo) {
    // артист найден в Deezer, но без превью — фото остаётся, треки из NG
    return { ...deezerInfo, tracks };
  }
  return { id: null, name: String(name), picture: null, tracks };
}

/** Альбом трека: полный список треков этого альбома */
async function albumInfo(track, limit = 60) {
  if (!track) return null;
  const q = [track.artist, track.album || track.title].filter(Boolean).join(' ');
  const s = await json('https://api.deezer.com/search/album?q=' + encodeURIComponent(q) + '&limit=8', {
    timeout: 15000,
  });
  const list = (s.data || []).filter((a) => a && a.id);
  const alb = String(track.album || '').trim().toLowerCase();
  const art = String(track.artist || '').trim().toLowerCase();
  const sameArtist = (a) => !art || String((a.artist && a.artist.name) || '').trim().toLowerCase() === art;
  const album =
    list.find((a) => alb && String(a.title || '').trim().toLowerCase() === alb && sameArtist(a)) ||
    list.find(sameArtist) ||
    list[0];
  if (!album) return null;

  const [info, tr] = await Promise.all([
    json(`https://api.deezer.com/album/${album.id}`, { timeout: 15000 }),
    json(`https://api.deezer.com/album/${album.id}/tracks?limit=${limit}`, { timeout: 15000 }),
  ]);
  const cover =
    album.cover_xl || album.cover_big || info.cover_xl || info.cover_big || null;
  const artistOut = (info.artist && info.artist.name) || (album.artist && album.artist.name) || track.artist || '';
  const tracks = (tr.data || [])
    .filter((r) => r && r.preview)
    .map((r) =>
      mapDeezerTrack({
        ...r,
        artist: r.artist || { name: artistOut },
        album: { title: info.title || album.title, cover_xl: cover },
      })
    )
    .slice(0, limit);

  return {
    id: album.id,
    title: info.title || album.title || '',
    artist: artistOut,
    cover,
    date: info.release_date || '',
    tracks,
  };
}

module.exports = { search, searchArtists, charts, newReleases, similarTo, relatedArtists, similarTracks, deezer, releasesOf, artistInfo, albumInfo, mapDeezerTrack };
