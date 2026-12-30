/* Первичный экран: чёрный фон + размытый макет приложения + этапы с анимациями */

import { t, setLang, LANGS, getLang } from './i18n.js';
import { SOURCE_META, esc, toast, flagHTML, sourceIcon } from './ui.js';
import { SWATCH_COLORS, app } from './app.js';
import { startBot, onLogin } from './bot.js';

const ALL_STEPS = ['welcome', 'lang', 'theme', 'system', 'sources', 'telegram', 'done'];

/* светлая тема? на тёмных чёрный акцент не показываем */
const isLightTheme = (th) => {
  const eff = th === 'system' ? app.info?.systemTheme || 'dark' : th;
  return eff === 'light' || eff === 'white';
};

function mockHTML(mobile) {
  // на телефоне макет приложения свой: без боковой панели,
  // с вкладками снизу — как в самом приложении
  if (mobile) {
    return `
  <div class="ob-mock m" aria-hidden="true">
    <div class="m-top"><i class="m-brand"></i><i class="m-ic"></i></div>
    <div class="m-hero"></div>
    <div class="m-cards">
      ${Array.from({ length: 6 })
        .map(() => `<div class="mock-card"></div>`)
        .join('')}
    </div>
    <div class="m-player">
      <span class="mp-art"></span>
      <div style="flex:1">
        <div class="mp-line w1"></div>
        <div class="mp-line w2"></div>
      </div>
      <span class="m-play"></span>
    </div>
    <div class="m-nav"><i class="on"></i><i></i><i></i><i></i></div>
  </div>`;
  }
  return `
  <div class="ob-mock" aria-hidden="true">
    <div class="mock-side">
      <div class="mock-brand"><img src="../assets/icon.png" alt=""><i></i></div>
      <div class="mock-nav on"></div>
      <div class="mock-nav"></div>
      <div class="mock-nav"></div>
      <div class="mock-nav"></div>
      <div style="flex:1"></div>
      <div class="mock-nav"></div>
    </div>
    <div class="mock-main">
      <div class="mock-hero"></div>
      <div class="mock-cards">
        ${Array.from({ length: 7 })
          .map(() => `<div class="mock-card"></div>`)
          .join('')}
      </div>
    </div>
    <div class="mock-player">
      <div class="mp-art"></div>
      <div style="flex:1">
        <div class="mp-line w1"></div>
        <div class="mp-line w2"></div>
      </div>
      <div class="mp-line" style="width:26%"></div>
    </div>
  </div>`;
}

export function runOnboarding(settings, onFinish) {
  const root = document.getElementById('onboarding');
  const draft = {
    lang: settings.lang || 'ru',
    theme: settings.theme || 'dark',
    accent: settings.accent || 'blue',
    autolaunch: !!settings.autolaunch,
    sources: { ...(settings.sources || { youtube: true, spotify: true, soundcloud: true, web: true }) },
    token: '',
    tgConnected: false,
  };

  let index = 0;
  let busy = false;

  // на телефоне онбординг другой, но в той же стилистике:
  // колонка на весь экран, шаги листаются, кнопки закреплены снизу
  const mobile = !!window.duopi.__bridge;
  root.classList.toggle('m', mobile);

  // на телефоне автозапуск вместе с системой не нужен — шаг пропускаем
  const STEPS = mobile ? ALL_STEPS.filter((s) => s !== 'system') : ALL_STEPS;

  root.hidden = false;
  root.innerHTML = `
    ${mockHTML(mobile)}
    <div class="aurora">
      <span class="blob b1"></span><span class="blob b2"></span>
      <span class="blob b3"></span><span class="blob b4"></span>
    </div>
    <div class="ob-shade"></div>
    <div class="ob-stage">
      <div class="ob-progress" id="ob-progress"></div>
      <div class="ob-card" id="ob-card"></div>
      <div class="ob-nav" id="ob-nav"></div>
    </div>`;

  const card = root.querySelector('#ob-card');
  const nav = root.querySelector('#ob-nav');
  const progress = root.querySelector('#ob-progress');

  function renderProgress() {
    progress.innerHTML = STEPS.map((_, i) => `<span class="ob-dot ${i < index ? 'done' : i === index ? 'on' : ''}"></span>`).join('');
  }

  function renderNav() {
    const isLast = index === STEPS.length - 1;
    const isFirst = index === 0;
    const onTg = STEPS[index] === 'telegram';
    // «Далее» на шаге Telegram открывается только после входа, но вход
    // необязателен: рядом всегда стоит «Пропустить» — войти можно позже
    // (Настройки → Профиль) или включить гостевой режим
    const locked = onTg && !draft.tgConnected;
    const skipIds = ['welcome', 'done'];
    nav.innerHTML = `
      ${isFirst || onTg ? '' : `<button class="ob-btn text" id="ob-back" type="button"><span class="material-symbols-outlined">arrow_back</span>${esc(t('ob_back'))}</button>`}
      <span class="spacer"></span>
      ${
        skipIds.includes(STEPS[index])
          ? ''
          : `<button class="ob-btn text" id="ob-skip" type="button">${esc(t('ob_skip'))}</button>`
      }
      <button class="ob-btn primary" id="ob-next" type="button" ${busy || locked ? 'disabled' : ''}>
        ${isLast ? esc(t('ob_open')) : esc(onTg ? t('ob_tg_next') : t('ob_next'))}
        <span class="material-symbols-outlined">${isLast ? 'rocket_launch' : 'arrow_forward'}</span>
      </button>`;

    nav.querySelector('#ob-back')?.addEventListener('click', () => go(-1));
    nav.querySelector('#ob-skip')?.addEventListener('click', () => {
      if (STEPS[index] === 'telegram') toast(t('tg_skip_later'), 'info');
      go(1);
    });
    nav.querySelector('#ob-next')?.addEventListener('click', async () => {
      if (busy) return;
      if (STEPS[index] === 'done') return finish();
      if (STEPS[index] === 'telegram' && !draft.tgConnected) {
        toast(t('tg_login_required'), 'info');
        return;
      }
      await go(1);
    });
  }

  async function go(delta) {
    const next = index + delta;
    if (next < 0 || next >= STEPS.length) return;

    // применяем выбор языка сразу, чтобы анимации и тексты были правильными
    if (STEPS[index] === 'lang') {
      setLang(draft.lang);
      document.documentElement.lang = draft.lang;
    }

    const current = card.querySelector('.ob-step.on');
    if (current) {
      current.classList.add('leaving');
      await wait(220);
    }
    index = next;
    render();
  }

  function wait(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  function render() {
    renderProgress();
    renderNav();
    const back = index > 0 && STEPS[index] !== 'telegram';
    card.innerHTML = `<div class="ob-step on ${back ? 'back' : ''}">${stepBody(STEPS[index])}</div>`;
    bindStep(STEPS[index]);
  }

  /* ─────────── тело шагов ─────────── */

  function stepBody(id) {
    switch (id) {
      case 'welcome':
        return `
          <div class="ob-logo">
            <img src="../assets/icon.png" alt="duopi">
            <div class="ob-wordmark">duopi</div>
            <div class="ob-tagline">${esc(t('ob_welcome_text'))}</div>
          </div>`;

      case 'lang':
        return `
          <div class="ob-kicker">${esc(t('onboarding_kicker'))} · 1 / 5</div>
          <h2 class="ob-title">${esc(t('ob_lang_title'))}</h2>
          <p class="ob-text">${esc(t('ob_lang_text'))}</p>
          <div class="ob-body">
            <div class="ob-choices cols-2">
              ${LANGS.map(
                (l) => `
                <button class="ob-choice ${draft.lang === l.code ? 'on' : ''}" data-ob-lang="${l.code}" type="button">
                  ${flagHTML(l.code)}
                  <span class="txt"><b>${esc(l.name)}</b><span>${esc(l.native)}</span></span>
                  <span class="check"><span class="material-symbols-outlined" style="font-size:13px">check</span></span>
                </button>`
              ).join('')}
            </div>
          </div>`;

      case 'theme':
        return `
          <div class="ob-kicker">${esc(t('onboarding_kicker'))} · 2 / 5</div>
          <h2 class="ob-title">${esc(t('ob_theme_title'))}</h2>
          <p class="ob-text">${esc(t('ob_theme_text'))}</p>
          <div class="ob-body">
            <div class="ob-choices cols-3">
              ${[
                ['dark', 'dark', t('theme_dark')],
                ['light', 'light', t('theme_light')],
                ['white', 'white', t('theme_white')],
                ['gray', 'gray', t('theme_gray')],
                ['amoled', 'amoled', t('theme_amoled')],
                ['lite', 'lite', t('theme_lite')],
                ['system', 'system', t('theme_system')],
              ]
                .map(
                  ([v, cls, label]) => `
                <button class="ob-choice ${draft.theme === v ? 'on' : ''}" data-ob-theme="${v}" type="button">
                  <span class="mini-preview ${cls}"></span>
                  <span class="txt"><b>${esc(label)}</b></span>
                  <span class="check"><span class="material-symbols-outlined" style="font-size:13px">check</span></span>
                </button>`
                )
                .join('')}
            </div>
            <div style="margin-top:8px">
              <div class="sw-label" style="margin-bottom:10px">${esc(t('ob_accent'))}</div>
              <div class="ob-swatches">
                ${Object.entries(SWATCH_COLORS)
                  .map(
                    ([k, c]) => `
                  <button class="ob-swatch ${draft.accent === k ? 'on' : ''} ${k === 'black' && !isLightTheme(draft.theme) ? 'off' : ''}" data-ob-accent="${k}" type="button"
                    style="background:${c[0]}" title="${k}"></button>`
                  )
                  .join('')}
              </div>
            </div>
          </div>`;

      case 'system':
        return `
          <div class="ob-kicker">${esc(t('onboarding_kicker'))} · 3 / 5</div>
          <h2 class="ob-title">${esc(t('ob_system_title'))}</h2>
          <p class="ob-text">${esc(t('ob_system_text'))}</p>
          <div class="ob-body">
            <div class="ob-toggles">
              <div class="ob-toggle ${draft.autolaunch ? 'on' : ''}" data-ob-autolaunch>
                <div class="src-ico web"><span class="material-symbols-outlined">power_settings_new</span></div>
                <div class="t-main">
                  <b>${esc(t('ob_system_on'))}</b>
                  <span>${esc(t('ob_system_hint'))}</span>
                </div>
                <span class="switch ${draft.autolaunch ? 'on' : ''}"></span>
              </div>
            </div>
            <p class="ob-note">${esc(t('autolaunch_hint'))}</p>
          </div>`;

      case 'sources':
        return `
          <div class="ob-kicker">${esc(t('onboarding_kicker'))} · 4 / 5</div>
          <h2 class="ob-title">${esc(t('ob_sources_title'))}</h2>
          <p class="ob-text">${esc(t('ob_sources_text'))}</p>
          <div class="ob-body">
            <div class="ob-toggles">
              ${Object.keys(SOURCE_META)
                .map((k) => {
                  const on = draft.sources[k] !== false;
                  return `
                  <div class="ob-toggle ${on ? 'on' : ''}" data-ob-src="${k}">
                    <div class="src-ico ${k}">${sourceIcon(k)}</div>
                    <div class="t-main">
                      <b>${esc(t('src_' + k))}</b>
                      <span>${esc(t('src_' + k + '_hint'))}</span>
                    </div>
                    <span class="switch ${on ? 'on' : ''}"></span>
                  </div>`;
                })
                .join('')}
            </div>
          </div>`;

      case 'telegram':
        return `
          <div class="ob-kicker">${esc(t('onboarding_kicker'))} · 5 / 5</div>
          <h2 class="ob-title">${esc(t('ob_tg_title'))}</h2>
          <p class="ob-text">${esc(t('ob_tg_text'))}</p>
          <div class="ob-body ob-tg">
            <div class="tg-steps">
              <div class="tg-step">
                <span class="tg-num">1</span>
                <div>${esc(t('tg_step1'))}: <code>@duopimusic_bot</code>, ${esc(t('tg_step1_end'))}
                  <div style="margin-top:8px">
                    <button class="ob-btn ghost" id="ob-botfather" type="button" style="padding:9px 16px;font-size:13.5px">
                      <span class="material-symbols-outlined">open_in_new</span>@duopimusic_bot
                    </button>
                  </div>
                </div>
              </div>
              <div class="tg-step"><span class="tg-num">2</span><div>${esc(t('tg_step2'))} — ${esc(t('tg_step2_d'))}</div></div>
            </div>
            <div id="ob-tg-form">
              <button class="ob-btn primary" id="ob-connect" type="button">${esc(t('tg_login'))}</button>
            </div>
            <div id="ob-tg-live"></div>
          </div>`;

      case 'done':
        return `
          <div class="ob-step-inner ob-done" style="display:flex;flex-direction:column;align-items:center;justify-content:center;flex:1;gap:18px">
            <div class="ob-check"><span class="material-symbols-outlined">check</span></div>
            <h2>${esc(t('ob_done_title'))}</h2>
            <p>${esc(t('ob_done_text'))}</p>
            <div class="ob-note">${Object.values(draft.sources).filter((v) => v !== false).length} ${esc(
              t('sources').toLowerCase()
            )} · ${esc(draft.tgConnected ? t('tg_connected') : t('tg_skip'))}</div>
          </div>`;
    }
    return '';
  }

  /* ─────────── обработчики шагов ─────────── */

  function bindStep(id) {
    if (id === 'lang') {
      card.querySelectorAll('[data-ob-lang]').forEach((b) =>
        b.addEventListener('click', () => {
          draft.lang = b.dataset.obLang;
          setLang(draft.lang);
          card.querySelectorAll('[data-ob-lang]').forEach((x) => x.classList.toggle('on', x === b));
          renderNav();
        })
      );
    }

    if (id === 'theme') {
      card.querySelectorAll('[data-ob-theme]').forEach((b) =>
        b.addEventListener('click', () => {
          draft.theme = b.dataset.obTheme;
          // чёрный акцент убран из палитры — заменяем на серый
          if (draft.accent === 'black') draft.accent = 'gray';
          applyPreviewTheme();
          card.querySelectorAll('[data-ob-theme]').forEach((x) => x.classList.toggle('on', x === b));
          card.querySelectorAll('[data-ob-accent]').forEach((x) => {
            x.classList.toggle('off', x.dataset.obAccent === 'black' && !isLightTheme(draft.theme));
            x.classList.toggle('on', x.dataset.obAccent === draft.accent);
          });
        })
      );
      card.querySelectorAll('[data-ob-accent]').forEach((b) =>
        b.addEventListener('click', () => {
          if (b.dataset.obAccent === 'black' && !isLightTheme(draft.theme)) return;
          draft.accent = b.dataset.obAccent;
          applyPreviewTheme();
          card.querySelectorAll('[data-ob-accent]').forEach((x) => x.classList.toggle('on', x === b));
        })
      );
    }

    if (id === 'system') {
      card.querySelector('[data-ob-autolaunch]')?.addEventListener('click', (e) => {
        draft.autolaunch = !draft.autolaunch;
        e.currentTarget.classList.toggle('on', draft.autolaunch);
        e.currentTarget.querySelector('.switch').classList.toggle('on', draft.autolaunch);
      });
    }

    if (id === 'sources') {
      card.querySelectorAll('[data-ob-src]').forEach((row) =>
        row.addEventListener('click', () => {
          const k = row.dataset.obSrc;
          const next = !(draft.sources[k] !== false);
          if (!next && Object.values(draft.sources).filter((v) => v !== false).length === 1) {
            toast(t('src_desc'), 'info');
            return;
          }
          draft.sources[k] = next;
          row.classList.toggle('on', next);
          row.querySelector('.switch').classList.toggle('on', next);
        })
      );
    }

    if (id === 'telegram') {
      card.querySelector('#ob-botfather')?.addEventListener('click', () => window.duopi.shell.open('https://t.me/duopimusic_bot'));
      card.querySelector('#ob-connect')?.addEventListener('click', async () => {
        const btn = card.querySelector('#ob-connect');
        const live = card.querySelector('#ob-tg-live');
        btn.disabled = true;
        btn.innerHTML = `<span class="spinner"></span>${esc(t('tg_connecting'))}`;
        try {
          // бот стартует на вшитом токене и выдаёт одноразовый ключ
          const info = await startBot('');
          draft.tgKey = info.code;
          live.innerHTML = `
            <div class="ob-code">
              <div>
                <div class="hint">${esc(t('tg_send_code'))} — @${esc(info.username)}</div>
                <div class="digits">${esc(info.code)}</div>
                <div class="hint" style="margin-top:6px;opacity:.75">${esc(t('tg_key_hint'))}</div>
              </div>
            </div>
            <div class="tg-wait"><span class="spinner"></span>${esc(t('tg_wait'))}</div>`;
          const off = onLogin(() => {
            off();
            draft.tgConnected = true;
            live.innerHTML = `<div class="ob-ok"><span class="material-symbols-outlined">verified</span>${esc(
              t('tg_logged_in')
            )} — @${esc(info.username)}</div>`;
            renderNav();
            // приложение само продолжает этап после подтверждения ботом
            setTimeout(() => {
              if (STEPS[index] === 'telegram' && !busy) go(1);
            }, 900);
          });
        } catch (e) {
          live.innerHTML = `<div class="ob-note" style="color:#fca5a5">${esc(t('tg_not_found'))}: ${esc(e.message || '')}</div>`;
        } finally {
          btn.disabled = false;
          btn.textContent = t('tg_login');
        }
      });
    }
  }

  function applyPreviewTheme() {
    const root = document.documentElement;
    const effective = draft.theme === 'system' ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : draft.theme;
    root.dataset.theme = effective;
    root.dataset.accent = draft.accent;
    root.style.setProperty('--accent', SWATCH_COLORS[draft.accent][0]);
  }

  async function finish() {
    busy = true;
    renderNav();
    try {
      await window.duopi.settings.set({
        onboarded: true,
        lang: draft.lang,
        theme: draft.theme,
        accent: draft.accent,
        // на телефоне автозапуск вместе с системой отключён
        autolaunch: mobile ? false : draft.autolaunch,
        sources: draft.sources,
      });
      try {
        await window.duopi.autolaunch.set(mobile ? false : draft.autolaunch);
      } catch {}
    } catch (e) {
      console.warn(e);
    }
    busy = false;
    root.style.animation = 'step-out .5s var(--ease) forwards';
    await wait(420);
    root.hidden = true;
    root.innerHTML = '';
    root.style.animation = '';
    onFinish();
  }

  render();
}
