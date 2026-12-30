'use strict';

/**
 * YouTube: поиск + получение прямого аудио-потока.
 * Использует youtubei.js (без API-ключей). Потоки запрашиваются «мобильным»
 * клиентом IOS — он отдаёт обычные URL, которые можно играть в <audio>.
 */

let innertube = null;
let innertubeBusy = null;

async function getInnertube() {
  if (innertube) return innertube;
  if (innertubeBusy) return innertubeBusy;
  innertubeBusy = (async () => {
    const mod = await import('youtubei.js');
    const { bigFetch } = require('./bigfetch.js');
    // свой fetch: в Electron стандартный undici роняет запросы YouTube
    // с UND_ERR_HEADERS_OVERFLOW (толстые заголовки через VPN)
    let lastErr = null;
    for (let i = 0; i < 3; i++) {
      try {
        const inn = await mod.Innertube.create({
          lang: 'ru',
          retrieve_player: true,
          fetch: bigFetch,
          // дисковый кэш youtubei: без него каждый запуск заново скачивает
          // и парсит плеер YouTube (~7–11 с) — главный источник лагов;
          // с кэшем повторный старт ~0.6 с
          cache: new mod.UniversalCache(true),
        });
        innertube = inn;
        return inn;
      } catch (e) {
        lastErr = e;
        if (process.env.DUOPI_DEBUG) console.log(`[yt] innertube init retry ${i + 1}: ${e.message}`);
        await new Promise((r) => setTimeout(r, 800 * (i + 1)));
      }
    }
    throw lastErr;
  })().finally(() => {
    innertubeBusy = null;
  });
  return innertubeBusy;
}

function thumbOf(v) {
  const list = v.thumbnails || v.thumbnail || [];
  const arr = Array.isArray(list) ? list : [];
  const last = arr[arr.length - 1];
  return last ? String(last.url || '') : null;
}

function toTrack(v, source = 'youtube') {
  const title = String((v.title && (v.title.text || v.title)) || '');
  if (!title || !v.id) return null;
  const durationText = v.duration && (v.duration.text || v.duration);
  const duration = typeof v.duration?.seconds === 'number' ? v.duration.seconds : secs(durationText);
  return {
    uid: `youtube:${v.id}`,
    id: String(v.id),
    source,
    title,
    artist: String((v.author && (v.author.name || v.author.text)) || v.author || 'YouTube'),
    album: '',
    duration: duration || 0,
    art: thumbOf(v),
    audio: null,
    ytId: String(v.id),
    scUrl: null,
    link: `https://www.youtube.com/watch?v=${v.id}`,
    preview: false,
  };
}

function secs(t) {
  if (!t) return 0;
  const p = String(t).split(':').map((n) => parseInt(n, 10));
  if (p.some(Number.isNaN)) return 0;
  return p.reduce((a, b) => a * 60 + b, 0);
}

async function search(query, limit = 20) {
  let items = [];
  let est = '0';
  for (let attempt = 0; attempt < 2; attempt++) {
    const yt = await getInnertube();
    const res = await yt.search(query);
    items = res.results || [];
    est = res.estimated_results;
    if (items.length >= 3) break;
    // пустой ответ — внутреннее состояние Innertube испорчено, начинаем заново
    innertube = null;
    if (process.env.DUOPI_DEBUG) console.log(`[yt.search] retry q=${query} items=${items.length}`);
  }
  if (process.env.DUOPI_DEBUG && items.length < 3) {
    const types = {};
    for (const it of items) types[it.type] = (types[it.type] || 0) + 1;
    console.log(`[yt.search] q=${query} items=${items.length} types=${JSON.stringify(types)} est=${est}`);
  }
  const out = [];
  for (const item of items) {
    if (item.type !== 'Video' && item.type !== 'CompactVideo') continue;
    const t = toTrack(item);
    if (t) out.push(t);
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * Прямая ссылка на аудио (itag 140, m4a).
 *
 * ВАЖНО: клиент VISIONOS, а не IOS. googlevideo режет IOS-URL примерно на
 * первые 1 МиБ (дальше 403 «server: gvs 1.0»), поэтому полный трек невозможно
 * выкачать. VISIONOS отдаёт файл целиком — проверено: no-range 200 (4047320
 * байт), все Range-окна 206.
 */
async function stream(videoId) {
  const yt = await getInnertube();
  // Пробуем несколько клиентов по порядку: VISIONOS (полный файл без
  // обрезки, unlike IOS), затем эмбед/TV — они чаще всего обходят
  // бот-чек. Сетевые сбои повторяем, playability-отказ — сразу к
  // следующему клиенту (повторять бессмысленно).
  let info = null;
  let lastErr = null;
  let loginRequired = false;
  for (const client of ['VISIONOS', 'WEB_EMBEDDED', 'TV_EMBEDDED', 'TV']) {
    for (let i = 0; i < 2; i++) {
      try {
        const cand = await yt.getBasicInfo(videoId, { client });
        if (cand && cand.playability_status?.status === 'OK' && cand.streaming_data) {
          info = cand;
          break;
        }
        const st = cand?.playability_status?.status || 'no-data';
        lastErr = new Error('playability ' + st);
        if (st === 'LOGIN_REQUIRED' || st === 'UNPLAYABLE') {
          if (st === 'LOGIN_REQUIRED') loginRequired = true;
          break; // отказ системный — следующий клиент
        }
      } catch (e) {
        lastErr = e;
        if (e.message && /unavailable/i.test(e.message)) break;
        if (i === 0) await new Promise((r) => setTimeout(r, 500)); // сетевой сбой
      }
    }
    if (info) break;
  }
  if (!info) {
    // Бот-чек: дальше перебирать видео-кандидатов бессмысленно —
    // resolve переключится на SoundCloud/поиск.
    const err = new Error('Видео недоступно' + (lastErr ? ': ' + lastErr.message : ''));
    if (loginRequired) err.code = 'ELOGIN';
    throw err;
  }
  const fmt = info.chooseFormat({ type: 'audio', quality: 'best', format: 'mp4' });
  if (!fmt || !fmt.url) throw new Error('Не удалось получить поток');
  if (!/^https:\/\//.test(fmt.url)) throw new Error('Пустой URL потока');
  if (process.env.DUOPI_DEBUG) {
    console.log(`[resolve] yt stream ok itag=${fmt.itag} clen=${fmt.content_length} c=${new URL(fmt.url).searchParams.get('c')}`);
  }
  return {
    url: fmt.url,
    mime: fmt.mime_type || 'audio/mp4',
    duration: info.basic_info?.duration || 0,
    title: info.basic_info?.title || '',
    artist: info.basic_info?.author || '',
    art: info.basic_info?.thumbnail?.[0]?.url || null,
    expiresAt: Date.now() + 1000 * 60 * 60 * 4,
  };
}

function collectVideos(node, out, seen, depth = 0) {
  if (!node || depth > 8) return;
  if (Array.isArray(node)) {
    for (const n of node) collectVideos(n, out, seen, depth + 1);
    return;
  }
  if (typeof node !== 'object') return;
  if ((node.type === 'Video' || node.type === 'CompactVideo') && node.id) {
    const t = toTrack(node);
    if (t && !seen.has(t.uid)) {
      seen.add(t.uid);
      out.push(t);
    }
    return;
  }
  for (const v of Object.values(node)) collectVideos(v, out, seen, depth + 1);
}

/** Лента рекомендаций с главной страницы YouTube */
async function home(limit = 24) {
  // Сетевые сбои (VPN) сбивают состояние Innertube — пересоздаём сессию и
  // повторяем один раз, прежде чем отдавать ошибку в UI.
  let out = [];
  const seen = new Set();
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const yt = await getInnertube();
      const feed = await yt.getHomeFeed();
      collectVideos(feed.items, out, seen);
      collectVideos(feed.contents, out, seen);
      collectVideos(feed.page, out, seen);
      out = out.slice(0, limit);
      if (out.length) return out;
    } catch (e) {
      if (process.env.DUOPI_DEBUG) console.log(`[yt.home] attempt ${attempt + 1} failed: ${e.message}`);
    }
    innertube = null; // битая сессия — создаём заново
    await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
  }

  if (!out.length) {
    // запасной вариант — тренды через поиск
    for (const q of ['популярная музыка 2026', 'top hits 2026']) {
      try {
        (await search(q, 10)).forEach((t) => {
          if (!seen.has(t.uid)) {
            seen.add(t.uid);
            out.push(t);
          }
        });
      } catch {}
      if (out.length >= limit) break;
    }
  }
  return out.slice(0, limit);
}

/** Похожие треки (для автоперехода и рекомендаций) */
async function related(videoId, limit = 15) {
  const yt = await getInnertube();
  const info = await yt.getInfo(videoId, { client: 'WEB' });
  const out = [];
  const seen = new Set([`youtube:${videoId}`]);
  for (const item of info.watch_next_feed || []) {
    if (item.type !== 'Video' && item.type !== 'CompactVideo') continue;
    const t = toTrack(item);
    if (t && !seen.has(t.uid)) {
      seen.add(t.uid);
      out.push(t);
    }
    if (out.length >= limit) break;
  }
  return out;
}

async function warm() {
  try {
    await getInnertube();
  } catch (e) {
    console.warn('[youtube] init:', e.message);
  }
}

module.exports = { search, stream, home, related, warm };
