/* Вспомогательные функции интерфейса */

import { t } from './i18n.js';

export const SOURCE_META = {
  youtube: { key: 'youtube', label: 'YouTube', icon: 'smart_toy' },
  spotify: { key: 'spotify', label: 'Spotify', icon: 'music_note' },
  soundcloud: { key: 'soundcloud', label: 'SoundCloud', icon: 'graphic_eq' },
  web: { key: 'web', label: 'Deezer', icon: 'language' },
  ng: { key: 'ng', label: 'Newgrounds', icon: 'electric_bolt' },
};

/* Настоящие логотипы источников (SVG, currentColor) */
const SOURCE_PATHS = {
  youtube:
    'M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z',
  spotify:
    'M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.98-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141C9.6 9.9 15 10.561 18.72 12.84c.361.181.54.78.241 1.2zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.721 1.621.539.3.719 1.02.419 1.56-.299.421-1.02.599-1.559.3z',
  soundcloud:
    'M23.999 14.165c-.052 1.796-1.612 3.169-3.4 3.169h-8.18a.68.68 0 0 1-.675-.683V7.862a.747.747 0 0 1 .452-.724s.75-.513 2.333-.513a5.364 5.364 0 0 1 2.763.755 5.433 5.433 0 0 1 2.57 3.54c.282-.08.574-.121.868-.12.884 0 1.73.358 2.347.992s.948 1.49.922 2.373ZM10.721 8.421c.247 2.98.427 5.697 0 8.672a.264.264 0 0 1-.53 0c-.395-2.946-.22-5.718 0-8.672a.264.264 0 0 1 .53 0ZM9.072 9.448c.285 2.659.37 4.986-.006 7.655a.277.277 0 0 1-.55 0c-.331-2.63-.256-5.02 0-7.655a.277.277 0 0 1 .556 0Zm-1.663-.257c.27 2.726.39 5.171 0 7.904a.266.266 0 0 1-.532 0c-.38-2.69-.257-5.21 0-7.904a.266.266 0 0 1 .532 0Zm-1.647.77a26.108 26.108 0 0 1-.008 7.147.272.272 0 0 1-.542 0 27.955 27.955 0 0 1 0-7.147.275.275 0 0 1 .55 0Zm-1.67 1.769c.421 1.865.228 3.5-.029 5.388a.257.257 0 0 1-.514 0c-.21-1.858-.398-3.549 0-5.389a.272.272 0 0 1 .543 0Zm-1.655-.273c.388 1.897.26 3.508-.01 5.412-.026.28-.514.283-.54 0-.244-1.878-.347-3.54-.01-5.412a.283.283 0 0 1 .56 0Zm-1.668.911c.4 1.268.257 2.292-.026 3.572a.257.257 0 0 1-.514 0c-.241-1.262-.354-2.312-.023-3.572a.283.283 0 0 1 .563 0Z',
  web: // Deezer
    'M.693 10.024c.381 0 .693-1.256.693-2.807 0-1.55-.312-2.807-.693-2.807C.312 4.41 0 5.666 0 7.217s.312 2.808.693 2.808ZM21.038 1.56c-.364 0-.684.805-.91 2.096C19.765 1.446 19.184 0 18.526 0c-.78 0-1.464 2.036-1.784 5-.312-2.158-.788-3.536-1.325-3.536-.745 0-1.386 2.704-1.62 6.472-.442-1.932-1.083-3.145-1.793-3.145s-1.35 1.213-1.793 3.145c-.242-3.76-.874-6.463-1.628-6.463-.537 0-1.013 1.378-1.325 3.535C6.938 2.036 6.262 0 5.474 0c-.658 0-1.247 1.447-1.602 3.665-.217-1.291-.546-2.105-.91-2.105-.675 0-1.221 2.807-1.221 6.272 0 3.466.546 6.273 1.221 6.273.277 0 .537-.476.736-1.273.32 2.928.996 4.938 1.776 4.938.606 0 1.143-1.204 1.507-3.11.251 3.622.875 6.195 1.602 6.195.46 0 .875-1.023 1.187-2.677C10.142 21.6 11 24 12.004 24c1.005 0 1.863-2.4 2.235-5.822.312 1.654.727 2.677 1.186 2.677.728 0 1.352-2.573 1.603-6.195.364 1.906.9 3.11 1.507 3.11.78 0 1.455-2.01 1.775-4.938.208.797.46 1.273.737 1.273.675 0 1.22-2.807 1.22-6.273-.008-3.457-.553-6.272-1.23-6.272ZM23.307 10.024c.381 0 .693-1.256.693-2.807 0-1.55-.312-2.807-.693-2.807-.381 0-.693 1.256-.693 2.807s.312 2.808.693 2.808Z',
  ng: // Newgrounds — официальный логотип (Simple Icons, знак NG)
    'M1.187 3.236C.397 3.966.002 4.876.002 5.97v15.584c-.02.243.101.364.365.364H3.07c.243 0 .365-.121.365-.364V6.03c0-.405.212-.608.638-.608H6.29c.405 0 .608.203.608.608v15.523c0 .243.142.364.425.364h2.643c.243 0 .374-.121.395-.364V5.97c-.02-1.093-.415-2.005-1.185-2.734A4.047 4.047 0 0 0 6.29 2.082H4.073c-1.134 0-2.096.385-2.886 1.154m20.9 18.105c.263-.162.506-.344.728-.547.79-.77 1.185-1.68 1.185-2.734v-5.62c-.02-.263-.152-.394-.395-.394h-4.374c-.263 0-.395.131-.395.394v2.522c0 .263.132.395.395.395h.941c.244 0 .365.141.365.425v2.278c0 .385-.192.577-.577.577h-2.248c-.425 0-.638-.192-.638-.577V6.03c0-.404.213-.607.638-.607h2.248c.385 0 .577.203.577.608V8.34c-.02.243.111.374.395.394h2.673c.243-.02.375-.151.395-.394V5.97c0-1.073-.395-1.984-1.185-2.734-.81-.77-1.762-1.154-2.855-1.154h-2.248c-1.114 0-2.066.385-2.855 1.154-.83.75-1.236 1.66-1.216 2.734v12.09c-.02 1.053.385 1.965 1.216 2.734.222.203.465.385.729.547.627.385 1.336.577 2.126.577h2.248c.79 0 1.498-.192 2.126-.577Z',
};

/** SVG-логотип источника (или material-фолбэк) */
export function sourceIcon(key, cls = '') {
  const d = SOURCE_PATHS[key];
  if (!d) return `<span class="material-symbols-outlined ${cls}">music_note</span>`;
  return `<svg class="src-svg ${cls}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="${d}"/></svg>`;
}

export function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function fmtTime(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

export function greetingKey() {
  const h = new Date().getHours();
  if (h >= 5 && h < 12) return 'greeting_morning';
  if (h >= 12 && h < 18) return 'greeting_day';
  if (h >= 18 && h < 23) return 'greeting_evening';
  return 'greeting_night';
}

/**
 * Белый флаг языка: стилизованный флаг монохромом (белый/серый),
 * читается в любой теме. ru — триколор, en — Union Jack,
 * для остальных кодов — универсальный белый флаг.
 */
export function flagHTML(code = '') {
  const c = String(code).toLowerCase();
  if (c === 'ru' || c.startsWith('ru')) {
    return `<span class="flag-white" aria-hidden="true"><svg viewBox="0 0 24 16" width="23" height="15.5">
      <rect width="24" height="16" rx="3" fill="#101018"/>
      <path d="M3 0h18a3 3 0 0 1 3 3v2.33H0V3a3 3 0 0 1 3-3z" fill="#ffffff"/>
      <rect y="5.33" width="24" height="5.34" fill="#b9b9c6"/>
      <path d="M0 10.67h24v2.33a3 3 0 0 1-3 3H3a3 3 0 0 1-3-3z" fill="#6e6e7d"/>
      <rect x=".6" y=".6" width="22.8" height="14.8" rx="2.6" fill="none" stroke="rgba(255,255,255,.22)" stroke-width="1.2"/>
    </svg></span>`;
  }
  if (c === 'en' || c.startsWith('en') || c === 'gb' || c === 'uk') {
    return `<span class="flag-white" aria-hidden="true"><svg viewBox="0 0 24 16" width="23" height="15.5">
      <rect width="24" height="16" rx="3" fill="#101018"/>
      <path d="M0 0l24 16M24 0L0 16" stroke="#dcdce6" stroke-width="2.6"/>
      <path d="M0 0l24 16M24 0L0 16" stroke="#101018" stroke-width="1"/>
      <path d="M12 0v16M0 8h24" stroke="#101018" stroke-width="6.4"/>
      <path d="M12 0v16M0 8h24" stroke="#ffffff" stroke-width="4.2"/>
      <rect x=".6" y=".6" width="22.8" height="14.8" rx="2.6" fill="none" stroke="rgba(255,255,255,.22)" stroke-width="1.2"/>
    </svg></span>`;
  }
  return `<span class="flag-white" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20">
    <path d="M5.5 21.5V3.2" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" fill="none"/>
    <path d="M6.6 4.4c2.8-1.5 5.3 1.3 8.1 0s5.2-1 7.4.5v8.4c-2.2-1.5-4.6-.7-7.4.7s-5.3-1.5-8.1 0z" fill="currentColor"/>
  </svg></span>`;
}

/** Обложка трека: картинка или аккуратный плейсхолдер */
export function artHTML(track) {
  const fallback = `<div class="fallback"><span class="material-symbols-outlined">music_note</span></div>`;
  if (track && track.art) {
    return `${fallback}<img src="${esc(track.art)}" alt="" loading="lazy" onerror="this.remove()">`;
  }
  return fallback;
}

export function badgeHTML(source) {
  const m = SOURCE_META[source] || SOURCE_META.web;
  return `<span class="badge ${m.key}">${sourceIcon(m.key, 'badge-ico')}${esc(m.label)}</span>`;
}

export function toast(message, icon = 'check_circle') {
  const host = document.getElementById('toasts');
  if (!host) return;
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = `<span class="material-symbols-outlined">${icon}</span><span>${esc(message)}</span>`;
  host.appendChild(el);
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 320);
  }, 2600);
  while (host.children.length > 4) host.firstChild.remove();
}

/** Карточка трека */
export function cardHTML(track, opts = {}) {
  const meta = SOURCE_META[track.source] || SOURCE_META.web;
  const rank = opts.rank ? `<span class="card-rank">${opts.rank}</span>` : '';
  return `
    <article class="card" data-uid="${esc(track.uid)}" tabindex="0">
      <div class="card-art">
        ${artHTML(track)}
        ${rank}
        <span class="badge ${meta.key} card-badge">${sourceIcon(meta.key, 'badge-ico')}${esc(meta.label)}</span>
        <button class="card-play" data-play="${esc(track.uid)}" type="button" aria-label="play">
          <span class="material-symbols-outlined">play_arrow</span>
        </button>
      </div>
      <button class="card-title" data-open-album type="button" title="${esc(track.title)}">${esc(track.title)}</button>
      <button class="card-sub" data-open-artist type="button" title="${esc(track.artist)}">
        ${esc(track.artist)}
        ${track.duration ? `<span>— ${fmtTime(track.duration)}</span>` : ''}
      </button>
    </article>`;
}

/**
 * Ключ лайка без учёта источника: один и тот же трек в YouTube, Spotify
 * или Deezer имеет разный uid, но одинаковое имя и исполнителя — лайк
 * должен быть виден во всех источниках сразу.
 */
export function favKey(track) {
  const norm = (s) =>
    String(s || '')
      .toLowerCase()
      .replace(/\s+(feat|ft|featuring|with|prod)\s+.*$/g, ' ')
      .replace(/[^a-zа-яё0-9]+/g, ' ')
      .trim();
  return `${norm(track?.title)} ∙ ${norm(track?.artist)}`;
}

/** Строка списка */
export function listItemHTML(track, opts = {}) {
  const meta = SOURCE_META[track.source] || SOURCE_META.web;
  const rank = opts.rank ? `<span class="list-meta">#${opts.rank}</span>` : '';
  const art = `<div class="list-art list-art-fallback">${
    track.art
      ? `<img src="${esc(track.art)}" alt="" loading="lazy" onerror="this.remove()">`
      : `<span class="material-symbols-outlined">music_note</span>`
  }<button class="art-play" type="button" title="${t('play')}" aria-label="${t('play')}">
      <span class="material-symbols-outlined">play_arrow</span>
    </button></div>`;
  return `
    <div class="list-item" data-uid="${esc(track.uid)}" tabindex="0">
      ${art}
      <div class="list-main">
        <button class="list-title" data-open-album type="button">${esc(track.title)}</button>
        <button class="list-sub" data-open-artist type="button">${esc(track.artist)}${track.album ? ' — ' + esc(track.album) : ''}</button>
      </div>
      <div class="list-actions">
        ${rank}
        <button class="icon-btn" data-fav="${esc(track.uid)}" data-favkey="${esc(favKey(track))}" type="button" title="${t('favorites_title')}">
          <span class="material-symbols-outlined">favorite</span>
        </button>
        ${
          opts.download
            ? `<button class="icon-btn" data-download="${esc(track.uid)}" type="button" title="${t('download')}">
          <span class="material-symbols-outlined">download</span>
        </button>`
            : ''
        }
        ${
          opts.remove
            ? `<button class="icon-btn" data-remove="${esc(track.uid)}" type="button" title="${t('pl_remove_track')}">
          <span class="material-symbols-outlined">delete</span>
        </button>`
            : ''
        }
        <button class="icon-btn" data-queue="${esc(track.uid)}" type="button" title="${t('add_queue')}">
          <span class="material-symbols-outlined">playlist_add</span>
        </button>
        <button class="icon-btn" data-open="${esc(track.uid)}" type="button" title="${t('open_external')}">
          <span class="material-symbols-outlined">open_in_new</span>
        </button>
      </div>
    </div>`;
}

export function skeletonRow(n = 6) {
  return `<div class="skel-row">${Array.from({ length: n })
    .map(() => `<div class="skeleton skel-card"></div>`)
    .join('')}</div>`;
}

export function emptyHTML(icon, title, sub, action = '') {
  return `<div class="empty">
    <span class="material-symbols-outlined">${icon}</span>
    <h3>${esc(title)}</h3>
    <p>${esc(sub)}</p>
    ${action}
  </div>`;
}

/** Сегментированный переключатель с подвижной «пилюлей».
    item может нести icon — HTML иконки: он показывается только при
    включённом «Только иконки» (текст при этом скрывается). */
export function segmented(host, items, value, onChange) {
  host.innerHTML =
    `<span class="seg-pill"></span>` +
    items
      .map(
        (i) =>
          `<button type="button" data-v="${i.v}">${
            i.icon ? `<span class="seg-ico">${i.icon}</span>` : ''
          }<span class="seg-label">${esc(i.label)}</span></button>`
      )
      .join('');
  const pill = host.querySelector('.seg-pill');
  const btns = [...host.querySelectorAll('button')];

  const sync = () => {
    btns.forEach((b) => b.classList.toggle('on', b.dataset.v === value));
    const active = btns.find((b) => b.dataset.v === value) || btns[0];
    if (active && pill) {
      pill.style.width = active.offsetWidth + 'px';
      pill.style.transform = `translateX(${active.offsetLeft - 4}px)`;
    }
  };

  btns.forEach((b) =>
    b.addEventListener('click', () => {
      value = b.dataset.v;
      sync();
      onChange(value);
    })
  );
  requestAnimationFrame(sync);
  setTimeout(sync, 120);
  return sync;
}
