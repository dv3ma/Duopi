/**
 * Оффлайн-кэш: треки избранного и обложки хранятся локально (IndexedDB),
 * поэтому избранное слушается без интернета.
 *
 *   • saveTrack()  — «скачать» трек: звук + обложка кладутся в базу;
 *   • getTrackBlob() — при воспроизведении сначала смотрим сюда,
 *     и только если файла нет — идём в сеть;
 *   • обложки: cacheArt()/artCached()/artBlobUrl() + глобальный fallback
 *     на картинку из кэша, если сеть не отвечает.
 */

const DB_NAME = 'duopi-offline';
const DB_VER = 1;
const TRACKS = 'tracks';
const ART = 'art';

let dbPromise = null;
const artIndex = new Set(); // url обложек, которые уже в базе
let artIndexReady = false;
const artBlobUrls = new Map(); // url → objectURL (чтобы не плодить ссылки)

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB недоступен'));
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(TRACKS)) db.createObjectStore(TRACKS, { keyPath: 'uid' });
      if (!db.objectStoreNames.contains(ART)) db.createObjectStore(ART, { keyPath: 'url' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Не удалось открыть кэш'));
  });
  return dbPromise;
}

function tx(store, mode, fn) {
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = fn(t.objectStore(store));
        t.oncomplete = () => resolve(req?.result);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      })
  );
}

/** Индекс обложек (ключи), чтобы показывать «локальную» версию сразу */
export async function loadArtIndex() {
  if (artIndexReady) return;
  try {
    const keys = await tx(ART, 'readonly', (s) => s.getAllKeys());
    (keys || []).forEach((k) => artIndex.add(k));
  } catch {
    /* базы нет — работаем без кэша */
  }
  artIndexReady = true;
}

/** Есть ли обложка локально (синхронно, после loadArtIndex) */
export function artCached(url) {
  return !!(url && artIndex.has(url));
}

/** Обложка из кэша (objectURL) — null, если не сохранялась */
export async function artBlobUrl(url) {
  if (!url) return null;
  if (artBlobUrls.has(url)) return artBlobUrls.get(url);
  try {
    const rec = await tx(ART, 'readonly', (s) => s.get(url));
    if (!rec?.blob) return null;
    const u = URL.createObjectURL(rec.blob);
    artBlobUrls.set(url, u);
    return u;
  } catch {
    return null;
  }
}

/** Скачать обложку в кэш (тихо, не бросает) */
export async function cacheArt(url) {
  if (!url || artIndex.has(url)) return false;
  try {
    const res = await fetch(url, { mode: 'cors' }).catch(() => fetch(url));
    if (!res.ok) return false;
    const blob = await res.blob();
    if (!blob.type.startsWith('image') && blob.size < 512) return false;
    await tx(ART, 'readwrite', (s) => s.put({ url, blob, savedAt: Date.now() }));
    artIndex.add(url);
    return true;
  } catch {
    return false;
  }
}

/* ───────────── треки ───────────── */

/** «Скачать» трек: звук по уже резолвленному URL + обложка.
 *  onProgress(0…1) — живой прогресс для анимации кнопки.
 *  gate() — вызывается перед каждым чтением из потока: пока он ждёт
 *  (пауза «Скачать всё»), загрузка замирает ровно на своём байте —
 *  продолжение идёт с того же места; брошенное исключение останавливает
 *  скачивание. Скачивание от плеера не зависит — gate чисто про загрузку. */
export async function saveTrack(track, audioUrl, { fetcher = fetch, onProgress, gate } = {}) {
  if (gate) await gate();
  const res = await fetcher(audioUrl, { credentials: 'omit' });
  if (!res.ok) throw new Error('Не удалось скачать трек (HTTP ' + res.status + ')');

  let blob;
  const total = Number(res.headers.get('content-length')) || 0;
  if (onProgress && res.body && typeof res.body.getReader === 'function') {
    // читаем потоком — так виден реальный прогресс скачивания
    const reader = res.body.getReader();
    const chunks = [];
    let loaded = 0;
    for (;;) {
      if (gate) await gate(); // пауза тут же замирает, чтение не идёт
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        loaded += value.length;
        onProgress(total > 0 ? Math.min(1, loaded / total) : 0);
      }
    }
    onProgress(1);
    blob = new Blob(chunks, { type: res.headers.get('content-type') || 'audio/mpeg' });
  } else {
    blob = await res.blob();
    onProgress?.(1);
  }
  const rec = {
    uid: track.uid,
    title: track.title || '',
    artist: track.artist || '',
    album: track.album || '',
    art: track.art || '',
    source: track.source || '',
    link: track.link || '',
    mime: res.headers.get('content-type') || blob.type || 'audio/mpeg',
    size: blob.size,
    blob,
    savedAt: Date.now(),
  };
  await tx(TRACKS, 'readwrite', (s) => s.put(rec));
  if (track.art) cacheArt(track.art).catch(() => {});
  return rec;
}

export async function getTrackBlob(uid) {
  try {
    const rec = await tx(TRACKS, 'readonly', (s) => s.get(uid));
    return rec?.blob || null;
  } catch {
    return null;
  }
}

export async function removeTrack(uid) {
  try {
    await tx(TRACKS, 'readwrite', (s) => s.delete(uid));
    return true;
  } catch {
    return false;
  }
}

export async function hasTrack(uid) {
  try {
    const rec = await tx(TRACKS, 'readonly', (s) => s.get(uid));
    return !!rec;
  } catch {
    return false;
  }
}

/** Список скачанных (без самих файлов — только метаданные) */
export async function listTracks() {
  try {
    const all = await tx(TRACKS, 'readonly', (s) => s.getAll());
    return (all || []).map(({ blob, ...rest }) => rest);
  } catch {
    return [];
  }
}

/* Глобальный fallback: картинка не загрузилась (нет сети) — берём из кэша */
if (typeof window !== 'undefined') {
  window.addEventListener(
    'error',
    (e) => {
      const el = e.target;
      if (!el || el.tagName !== 'IMG' || el.dataset.offlineFallback) return;
      const url = el.getAttribute('src');
      if (!url || url.startsWith('blob:')) return;
      el.dataset.offlineFallback = '1';
      artBlobUrl(url).then((u) => {
        if (u) el.src = u;
        else el.dataset.offlineFallback = '';
      });
    },
    true
  );
}

export const isOnline = () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false);
