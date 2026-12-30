/* Движок воспроизведения: <audio> для прямых потоков + виджет SoundCloud */

import { toast } from './ui.js';
import { t } from './i18n.js';
import * as offline from './offline.js';
import { setting } from './store.js';

const audio = document.getElementById('audio');
const scFrame = document.getElementById('sc-frame');

/* скачанные треки: objectURL переиспользуем в рамках сессии */
const blobUrls = new Map();
function blobUrlFor(blob, uid) {
  if (!blobUrls.has(uid)) blobUrls.set(uid, URL.createObjectURL(blob));
  return blobUrls.get(uid);
}

function noteHistory(track) {
  // если история выключена в настройках — не пишем
  if (setting('historyOn', true) === false) return;
  window.duopi.history
    .add(track)
    .then((list) => window.dispatchEvent(new CustomEvent('duopi:history', { detail: list })))
    .catch(() => {});
}

const state = {
  queue: [],
  index: -1,
  engine: null, // 'audio' | 'widget'
  playing: false,
  loading: false,
  position: 0,
  duration: 0,
  volume: 0.85,
  muted: false,
  shuffle: false,
  repeat: 'off', // off | all | one
};

const handlers = {};
export function on(evt, cb) {
  (handlers[evt] ||= new Set()).add(cb);
  return () => handlers[evt].delete(cb);
}
function emit(evt, payload) {
  for (const f of handlers[evt] || []) f(payload);
}

export const getState = () => state;
export const current = () => state.queue[state.index] || null;
export const isPlaying = () => state.playing;

/* ─────────────── виджет SoundCloud (postMessage) ─────────────── */

let widgetReady = false;
let widgetPoll = null;
let pendingPlay = false;

function wSend(method, value) {
  try {
    scFrame.contentWindow?.postMessage(JSON.stringify(value === undefined ? { method } : { method, value }), '*');
  } catch {}
}

function widgetUrl(permalink) {
  const p = new URLSearchParams({
    url: permalink,
    auto_play: 'true',
    // без enable_api=true виджет игнорирует postMessage:
    // пауза, перемотка и громкость не работают
    enable_api: 'true',
    hide_related: 'true',
    show_comments: 'false',
    show_user: 'false',
    show_reposts: 'false',
    visual: 'false',
    buying: 'false',
    liking: 'false',
    download: 'false',
    sharing: 'false',
    show_playcounts: 'false',
  });
  return `https://w.soundcloud.com/player/?${p.toString()}`;
}

function startWidgetTrack(track) {
  state.engine = 'widget';
  widgetReady = false;
  pendingPlay = true;
  stopAudioInternal();
  scFrame.src = widgetUrl(track.scUrl);
}

function stopWidget() {
  pendingPlay = false;
  widgetReady = false;
  clearInterval(widgetPoll);
  widgetPoll = null;
  try {
    wSend('pause');
  } catch {}
}

function startWidgetPolling() {
  clearInterval(widgetPoll);
  widgetPoll = setInterval(() => {
    if (state.engine === 'widget' && widgetReady) wSend('getPosition');
  }, 500);
}

window.addEventListener('message', (e) => {
  if (!e.origin || !e.origin.includes('soundcloud.com')) return;
  let d = e.data;
  if (typeof d === 'string') {
    try {
      d = JSON.parse(d);
    } catch {
      return;
    }
  }
  if (!d || typeof d !== 'object') return;
  // сообщения виджета обрабатываем только пока играет виджет —
  // после переключения на новый трек они не должны двигать прогресс
  if (state.engine !== 'widget') return;

  if (d.method === 'event') {
    const ev = d.event;
    if (ev === 'onReady') {
      widgetReady = true;
      wSend('setVolume', Math.round(state.volume * 100));
      wSend('getDuration');
      if (pendingPlay) {
        pendingPlay = false;
        wSend('play');
      }
    } else if (ev === 'onPlay') {
      state.playing = true;
      state.loading = false;
      emit('change');
      startWidgetPolling();
    } else if (ev === 'onPause') {
      if (state.playing) {
        state.playing = false;
        emit('change');
      }
    } else if (ev === 'onFinish') {
      state.playing = false;
      emit('change');
      handleEnded();
    } else if (ev === 'onError') {
      state.loading = false;
      state.playing = false;
      emit('change');
      toast(t('stream_error'), 'error');
    }
  } else if (d.method === 'getPosition' && typeof d.value === 'number') {
    state.position = d.value;
    emit('tick');
  } else if (d.method === 'getDuration' && typeof d.value === 'number' && d.value > 0) {
    if (Math.abs(state.duration - d.value) > 1) {
      state.duration = d.value;
      emit('change');
    }
  }
});

/* ─────────────── аудио-движок ─────────────── */

function stopAudioInternal() {
  try {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
  } catch {}
}

/** Полная остановка текущего воспроизведения: и аудио, и виджет SoundCloud. */
function stopCurrentPlayback() {
  if (state.engine === 'audio') stopAudioInternal();
  else if (state.engine === 'widget') stopWidget();
  // engine=null гасит все входящие события старого источника
  // (timeupdate, getPosition виджета) — прогресс-бар не ползёт,
  // пока грузится новый трек
  state.engine = null;
}

function startAudio(url, track) {
  state.engine = 'audio';
  stopWidget();
  audio.src = url;
  audio.volume = state.volume;
  audio.muted = state.muted;
  audio
    .play()
    .then(() => {
      state.playing = true;
      state.loading = false;
      emit('change');
    })
    .catch((err) => {
      state.playing = false;
      state.loading = false;
      emit('change');
      if (err && err.name !== 'AbortError') toast(t('stream_error'), 'error');
    });
}

// синхронизируем состояние с реальным элементом: если браузер сам
// поставил/снял паузу (клавиша пробела, системный медиа-клавиша и т.п.)
audio.addEventListener('play', () => {
  if (state.engine !== 'audio') return;
  if (!state.playing) {
    state.playing = true;
    state.loading = false;
    emit('change');
  }
});
audio.addEventListener('pause', () => {
  if (state.engine !== 'audio') return;
  if (state.playing) {
    state.playing = false;
    emit('change');
  }
});
audio.addEventListener('playing', () => {
  if (state.engine !== 'audio') return;
  state.loading = false;
  state.playing = true;
  emit('change');
});
audio.addEventListener('waiting', () => {
  if (state.engine !== 'audio') return;
  state.loading = true;
  emit('change');
});
audio.addEventListener('stalled', () => {
  if (state.engine !== 'audio') return;
  state.loading = true;
  emit('change');
});

audio.addEventListener('timeupdate', () => {
  if (state.engine !== 'audio') return;
  state.position = audio.currentTime || 0;
  emit('tick');
});
audio.addEventListener('durationchange', () => {
  if (state.engine !== 'audio') return;
  if (Number.isFinite(audio.duration) && audio.duration > 0) state.duration = audio.duration;
  emit('change');
});
audio.addEventListener('ended', () => {
  state.playing = false;
  emit('change');
  handleEnded();
});
audio.addEventListener('error', () => {
  if (state.engine !== 'audio' || !audio.src) return;
  const track = current();
  if (track && track.ytId && !audio.dataset.retried) {
    // поток протух — пробуем получить новый
    audio.dataset.retried = '1';
    state.loading = true;
    emit('change');
    window.duopi
      .resolve(track)
      .then((res) => {
        // пользователь мог переключиться на другой трек, пока ждали поток
        if (state.queue[state.index]?.uid !== track.uid) return;
        if (res.url) {
          audio.src = res.url;
          audio.play();
        }
      })
      .catch(() => {
        state.loading = false;
        state.playing = false;
        emit('change');
        toast(t('stream_error'), 'error');
      });
  } else {
    state.playing = false;
    state.loading = false;
    emit('change');
  }
});

/* ─────────────── логика очереди ─────────────── */

function nextIndex() {
  const n = state.queue.length;
  if (!n) return -1;
  if (state.shuffle && n > 1) {
    let i = state.index;
    while (i === state.index) i = Math.floor(Math.random() * n);
    return i;
  }
  if (state.index + 1 < n) return state.index + 1;
  if (state.repeat === 'all') return 0;
  return -1;
}

function prevIndex() {
  const n = state.queue.length;
  if (!n) return -1;
  if (state.position > 4) return state.index;
  if (state.index - 1 >= 0) return state.index - 1;
  return state.repeat === 'all' ? n - 1 : 0;
}

async function handleEnded() {
  if (state.repeat === 'one') {
    seek(0);
    play();
    return;
  }
  const n = nextIndex();
  if (n >= 0) {
    playIndex(n);
    return;
  }
  // очередь кончилась — продолжаем похожим с YouTube
  const track = current();
  if (track && track.ytId) {
    try {
      const rel = await window.duopi.related(track.ytId);
      if (rel && rel.length) {
        state.queue.push(...rel);
        emit('change');
        playIndex(state.index + 1);
        return;
      }
    } catch {}
  }
  state.playing = false;
  emit('change');
}

async function playIndex(i) {
  const track = state.queue[i];
  if (!track) return;
  // новый трек выбран — предыдущий обязан остановиться сразу,
  // а не играть, пока резолвится источник нового
  stopCurrentPlayback();
  state.index = i;
  state.position = 0;
  state.duration = track.duration || 0;
  state.loading = true;
  state.playing = false;
  emit('change');
  delete audio.dataset.retried;

  // «Музыка с устройства»: файл локальный, резолв источника не нужен
  if (track.localUrl) {
    state.duration = track.duration || 0;
    noteHistory(track);
    startAudio(track.localUrl, track);
    return;
  }

  // оффлайн-кэш: скачанный трек играем локально, без интернета
  const cached = await offline.getTrackBlob(track.uid).catch(() => null);
  if (cached) {
    if (state.queue[state.index]?.uid !== track.uid) return;
    state.duration = track.duration || 0;
    noteHistory(track);
    startAudio(blobUrlFor(cached, track.uid), track);
    return;
  }

  let res;
  try {
    res = await window.duopi.resolve(track);
  } catch (e) {
    state.loading = false;
    emit('change');
    toast(e && e.message ? e.message : t('stream_error'), 'error');
    return;
  }
  // пользователь мог переключить трек, пока мы ждали
  if (state.queue[state.index]?.uid !== track.uid) return;

  state.duration = res.duration || track.duration || 0;
  noteHistory(track);

  if (res.engine === 'widget' && track.scUrl) {
    startWidgetTrack(track);
  } else if (res.url) {
    startAudio(res.url, track);
  } else {
    state.loading = false;
    state.playing = false;
    emit('change');
    toast(t('no_source'), 'error');
  }
}

/* ─────────────── публичный API ─────────────── */

export function playTrack(track, list) {
  if (!track) return;
  if (Array.isArray(list) && list.length) {
    state.queue = list.slice();
    const i = state.queue.findIndex((x) => x.uid === track.uid);
    state.index = i >= 0 ? i : 0;
  } else {
    const i = state.queue.findIndex((x) => x.uid === track.uid);
    if (i >= 0) state.index = i;
    else {
      state.queue = [track, ...state.queue];
      state.index = 0;
    }
  }
  playIndex(state.index);
}

export function playQueue(list, index = 0) {
  if (!Array.isArray(list) || !list.length) return;
  state.queue = list.slice();
  state.index = Math.max(0, Math.min(index, list.length - 1));
  playIndex(state.index);
}

export function play() {
  const track = current();
  if (!track) return;
  if (state.engine === 'audio' && audio.src) {
    audio.play().catch(() => {});
  } else if (state.engine === 'widget') {
    wSend('play');
  } else {
    playIndex(state.index >= 0 ? state.index : 0);
  }
}

export function pause() {
  if (state.engine === 'audio') audio.pause();
  else if (state.engine === 'widget') wSend('pause');
}

export function toggle() {
  if (!current()) return;
  state.playing ? pause() : play();
}

export function next() {
  if (!state.queue.length) return;
  const n = state.shuffle && state.queue.length > 1 ? nextIndex() : state.index + 1 < state.queue.length ? state.index + 1 : state.repeat === 'all' ? 0 : -1;
  if (n >= 0) playIndex(n);
  else handleEnded();
}

export function prev() {
  if (!state.queue.length) return;
  playIndex(prevIndex());
}

export function seek(sec) {
  const target = Math.max(0, Math.min(sec, state.duration || sec));
  state.position = target;
  if (state.engine === 'audio' && audio.src) audio.currentTime = target;
  else if (state.engine === 'widget') wSend('seekTo', target);
  emit('tick');
}

export function setVolume(v) {
  state.volume = Math.max(0, Math.min(1, v));
  audio.volume = state.volume;
  if (state.engine === 'widget' && widgetReady) wSend('setVolume', Math.round(state.volume * 100));
  // Лёгкое событие: обновляем только ползунок/иконку, без полного
  // updatePlayer (иначе drag по громкости лагал и мигала обложка).
  emit('volume');
  persistVolume();
}

export function toggleMute() {
  state.muted = !state.muted;
  audio.muted = state.muted;
  emit('volume');
}

export function setShuffle(v) {
  state.shuffle = v === undefined ? !state.shuffle : !!v;
  emit('change');
}

export function cycleRepeat() {
  state.repeat = state.repeat === 'off' ? 'all' : state.repeat === 'all' ? 'one' : 'off';
  emit('change');
}

export function addToQueue(track) {
  if (!track) return;
  if (state.queue.some((x) => x.uid === track.uid)) return;
  if (state.index < 0) {
    state.queue = [track];
    state.index = 0;
    emit('change');
    return;
  }
  state.queue.splice(state.index + 1, 0, track);
  emit('change');
}

export function removeFromQueue(uid) {
  const i = state.queue.findIndex((x) => x.uid === uid);
  if (i < 0) return;
  state.queue.splice(i, 1);
  if (i < state.index) state.index--;
  else if (i === state.index) {
    state.index = Math.min(state.index, state.queue.length - 1);
    if (state.index >= 0) playIndex(state.index);
  }
  emit('change');
}

export function clearQueue() {
  state.queue = state.index >= 0 ? [state.queue[state.index]] : [];
  state.index = state.queue.length ? 0 : -1;
  emit('change');
}

export function jumpTo(i) {
  if (i < 0 || i >= state.queue.length) return;
  playIndex(i);
}

export function setQueue(list) {
  state.queue = Array.isArray(list) ? list.slice() : [];
  emit('change');
}

let volTimer = null;
function persistVolume() {
  clearTimeout(volTimer);
  volTimer = setTimeout(() => window.duopi.settings.set({ volume: state.volume }).catch(() => {}), 400);
}

export function init(initial = {}) {
  if (typeof initial.volume === 'number') {
    state.volume = initial.volume;
    audio.volume = state.volume;
  }
  state.shuffle = !!initial.shuffle;
  emit('change');
}
