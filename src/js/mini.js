/**
 * Мини-плеер — маленькое квадратное окно (main.js: MINI_W = MINI_H = 300).
 *
 * Вид: обложка (или превью) на весь фон, снизу название песни, под ним —
 * чуть затемнённый исполнитель; при появлении данных о новом треке
 * затемнение вспыхивает мягким glow-переходом. Снизу справа — кнопка паузы.
 *
 * Здесь рендерится вместо всего приложения: main.js перехватывает
 * ?mini=1 и вызывает runMini(). Сам плеер живёт в главном рендерере —
 * мини-окно только показывает состояние (player:onUpdate) и шлёт команды
 * (player:command → main → главный рендерер), поэтому звук не дублируется.
 *
 * Окно вызывается вручную: пункт «Мини-плеер» в меню трея или
 * window.duopi.player.open() из главного окна (автопоказа при сворачивании
 * больше нет — просьба пользователя).
 */

import { spawnSnow } from './winter.js';

let st = { title: '', artist: '', art: '', playing: false, loading: false, uid: '' };
/** uid последнего трека, для которого играли glow-переход затемнения */
let lastGlowUid = null;

export function runMini() {
  document.documentElement.classList.add('mini-mode');
  // всё приложение (включая фоновые декоры, аудио и панель очереди)
  // выкидывается — остаётся только компактный плеер
  document.body.innerHTML = `
    <div class="mini" id="mini">
      <div class="mini-bg" id="mini-bg" aria-hidden="true">
        <img id="mini-img" alt="" hidden />
        <span class="material-symbols-outlined" id="mini-art-ico">music_note</span>
      </div>
      <div class="mini-scrim" id="mini-scrim" aria-hidden="true"></div>
      <div class="mini-meta" id="mini-open" role="button" tabindex="0" title="Развернуть duopi">
        <b id="mini-title">duopi</b>
        <span id="mini-artist">Ничего не играет</span>
      </div>
      <div class="mini-controls">
        <button class="icon-btn mini-play" data-cmd="toggle" type="button" title="Пауза">
          <span class="material-symbols-outlined" id="mini-play-ico">pause</span>
        </button>
      </div>
      <button class="mini-expand" data-cmd="expand" type="button" title="Развернуть">
        <span class="material-symbols-outlined">open_in_full</span>
      </button>
    </div>`;

  // снежинки и в мини-окне — тот же слой, что и в главном приложении
  spawnSnow(document.body, 12);

  const cmd = (action) => window.duopi.player.command(action).catch(() => {});
  const expand = () => window.duopi.player.expand().catch(() => {});

  document.getElementById('mini').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cmd]');
    if (btn) {
      const a = btn.dataset.cmd;
      if (a === 'toggle') cmd(st.playing ? 'pause' : 'resume');
      else if (a === 'expand') expand();
      else cmd(a);
      return;
    }
    // клик по фону или названию — развернуть главное окно
    expand();
  });

  window.duopi.player.onUpdate(paint);
  window.duopi.player
    .get()
    .then((s) => paint(s))
    .catch(() => {});
  paint(st);
}

function paint(s) {
  if (s && typeof s === 'object') st = { ...st, ...s };
  const hasTrack = !!st.title;

  const title = document.getElementById('mini-title');
  const artist = document.getElementById('mini-artist');
  if (title) title.textContent = hasTrack ? st.title : 'duopi';
  if (artist) {
    artist.textContent = hasTrack ? st.artist || '—' : 'Ничего не играет';
    artist.classList.toggle('idle', !hasTrack);
  }

  const img = document.getElementById('mini-img');
  const artIco = document.getElementById('mini-art-ico');
  if (img && artIco) {
    if (st.art) {
      if (img.src !== st.art) img.src = st.art;
      img.hidden = false;
      artIco.hidden = true;
    } else {
      img.hidden = true;
      artIco.hidden = false;
    }
  }

  // появление данных о новом треке — мягкий glow-переход затемнения снизу
  const scrim = document.getElementById('mini-scrim');
  if (scrim && st.uid && st.uid !== lastGlowUid) {
    const first = lastGlowUid === null;
    lastGlowUid = st.uid;
    if (!first) {
      scrim.classList.remove('glow');
      // перезапуск анимации: снимаем класс, даём один кадр на сброс
      void scrim.offsetWidth;
      scrim.classList.add('glow');
    }
  }

  const playIco = document.getElementById('mini-play-ico');
  if (playIco) {
    const want = st.loading ? 'hourglass_top' : st.playing ? 'pause' : 'play_arrow';
    if (playIco.textContent !== want) playIco.textContent = want;
    const btn = playIco.closest('[data-cmd]');
    if (btn) btn.title = st.playing ? 'Пауза' : 'Продолжить';
  }
}
