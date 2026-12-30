'use strict';

/**
 * Тексты песен: LRCLIB (бесплатный API, без ключа).
 * Отдаём три формы:
 *   • lines  — строки с таймкодами (LRC) для синхронизации с плеером
 *   • plain  — обычный текст, если синхронизированного нет
 *   • found  — был ли текст вообще
 */

const { json } = require('./util');

const API = 'https://lrclib.net/api';

function clean(s) {
  return String(s || '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** LRC → [{ t, text }] ; невалидные строки пропускаем */
function parseLrc(lrc) {
  const out = [];
  for (const raw of String(lrc || '').split('\n')) {
    const m = raw.match(/^\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]\s*(.*)$/);
    if (!m) continue;
    const min = parseInt(m[1], 10);
    const sec = parseInt(m[2], 10);
    const frac = m[3] ? parseInt(m[3].padEnd(3, '0').slice(0, 3), 10) / 1000 : 0;
    const text = m[4].trim();
    if (!text) continue;
    out.push({ t: min * 60 + sec + frac, text });
  }
  return out.sort((a, b) => a.t - b.t);
}

/** Поиск точный → поиск по названию, если точного нет */
async function fetchLyrics(track) {
  const artist = clean(track.artist);
  const title = clean(track.title);
  if (!title) return { found: false };

  let data = null;
  try {
    data = await json(`${API}/get?artist_name=${encodeURIComponent(artist)}&track_name=${encodeURIComponent(title)}`, {
      headers: { 'User-Agent': 'duopi/1.0' },
      timeout: 8000,
    });
  } catch {
    data = null;
  }

  if (!data || (!data.syncedLyrics && !data.plainLyrics)) {
    try {
      const q = clean(`${artist} ${title}`);
      const list = await json(`${API}/search?q=${encodeURIComponent(q)}&limit=5`, {
        headers: { 'User-Agent': 'duopi/1.0' },
        timeout: 8000,
      });
      const arr = Array.isArray(list) ? list : [];
      data =
        arr.find((x) => clean(x.trackName).toLowerCase() === title.toLowerCase()) ||
        arr.find((x) => x.syncedLyrics) ||
        arr[0] ||
        null;
    } catch {
      data = null;
    }
  }

  if (!data || (!data.syncedLyrics && !data.plainLyrics)) return { found: false };

  const lines = data.syncedLyrics ? parseLrc(data.syncedLyrics) : [];
  return {
    found: true,
    lines: lines.length ? lines : [],
    plain: data.plainLyrics || '',
    instrumental: !!data.instrumental,
  };
}

module.exports = { fetchLyrics, parseLrc };
