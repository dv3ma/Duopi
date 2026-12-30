/* Точка входа рендерера */

import { app, initApp, applyTheme, applyLang, wireBotEvents } from './app.js';
import { toast } from './ui.js';
import { runOnboarding } from './onboarding.js';
import { runMini } from './mini.js';
import * as player from './player.js';

async function boot() {
  try {
    // свёрнутое окно: главное окно заменяется компактным мини-плеером
    if (new URLSearchParams(location.search).get('mini') === '1') {
      runMini();
      return;
    }
    // настройки уже начали грузиться в preload — переиспользуем,
    // а если ранний вызов не удался, спокойно запрашиваем ещё раз
    let settings = null;
    try {
      settings = await (window.duopi.settings.getEarly?.() || null);
    } catch {
      settings = null;
    }
    if (!settings) settings = await window.duopi.settings.get();
    const info = await window.duopi.info();
    // чёрный акцент убран из палитры цветов — старые сохранения переводим
    // в серый сразу при загрузке, чтобы в настройках не висел исчезнувший цвет
    if (settings.accent === 'black') {
      settings = { ...settings, accent: 'gray' };
      window.duopi.settings.set({ accent: 'gray' }).catch(() => {});
    }
    app.settings = settings;
    app.info = info;
    app.favorites = settings.favorites || [];
    app.history = settings.history || [];

    applyTheme(settings.theme, settings.accent);
    applyLang(settings.lang);

    wireWindow();
    wireHotkeys();
    wireBotEvents(); // события бота — сразу, чтобы вход работал ещё на онбординге

    if (settings.onboarded) {
      document.getElementById('onboarding').hidden = true;
      initApp(); // сначала рисуем всё: навигацию, плеер, экран
      document.getElementById('shell').hidden = false; // и только теперь показываем
    } else {
      document.getElementById('shell').hidden = true;
      runOnboarding(settings, () => {
        window.duopi.settings.get().then((s) => {
          app.settings = s;
          initApp();
          document.getElementById('shell').hidden = false;
        });
      });
    }

    // системная тема может смениться на лету
    window.duopi.theme.onUpdated((mode) => {
      if (app.settings?.theme === 'system') applyTheme('system', app.settings.accent);
    });

    // проверяем, что все музыкальные сервисы отвечают (при каждом запуске)
    if (settings.serviceCheck !== false) checkServices();
  } catch (e) {
    console.error('boot failed', e);
    document.body.innerHTML = `<div style="display:grid;place-items:center;height:100vh;font-family:system-ui;color:#eee;background:#08080e">
      <div style="text-align:center">
        <h2>duopi</h2>
        <p style="opacity:.6">Не удалось запустить интерфейс: ${String(e.message || e)}</p>
      </div>
    </div>`;
  }
}

function wireWindow() {
  document.getElementById('wc-min')?.addEventListener('click', () => window.duopi.window.minimize());
  document.getElementById('wc-max')?.addEventListener('click', async () => {
    await window.duopi.window.maximize();
  });
  document.getElementById('wc-close')?.addEventListener('click', () => window.duopi.window.close());

  window.duopi.window.onState(({ maximized }) => {
    const icon = document.querySelector('#wc-max .material-symbols-outlined');
    if (icon) icon.textContent = maximized ? 'filter_none' : 'crop_square';
  });
}

function wireHotkeys() {
  document.addEventListener('keydown', (e) => {
    const tag = (e.target.tagName || '').toLowerCase();
    const typing = tag === 'input' || tag === 'textarea';

    if (e.key === ' ' && !typing) {
      e.preventDefault();
      player.toggle();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      document.getElementById('q')?.focus();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key === 'ArrowRight') {
      e.preventDefault();
      player.next();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key === 'ArrowLeft') {
      e.preventDefault();
      player.prev();
      return;
    }
    if (!typing && e.key === 'ArrowUp') {
      e.preventDefault();
      player.setVolume(player.getState().volume + 0.05);
    }
    if (!typing && e.key === 'ArrowDown') {
      e.preventDefault();
      player.setVolume(player.getState().volume - 0.05);
    }
  });
}

/**
 * Проверка всех музыкальных сервисов при запуске: тайкаем каждый источник,
 * обновляем точки в боковой панели и один раз повторяем то, что не ответило.
 */
async function checkServices() {
  if (!window.duopi.services?.check) return;
  const paint = (res) => {
    for (const [key, info] of Object.entries(res || {})) {
      const dot = document.querySelector(`[data-side-src="${key}"]`);
      if (dot) {
        dot.classList.toggle('down', !info.ok);
        dot.title = info.ok ? `${key}: ok ${info.ms}ms` : `${key}: ${info.error || 'offline'}`;
      }
    }
  };
  try {
    let res = await window.duopi.services.check();
    paint(res);
    const bad = Object.entries(res).filter(([, r]) => !r.ok).map(([k]) => k);
    if (bad.length) {
      // одна тихая повторная попытка — VPN часто просыпается со второго раза
      await new Promise((r) => setTimeout(r, 8000));
      res = await window.duopi.services.check(bad);
      paint(res);
      const still = Object.entries(res).filter(([, r]) => !r.ok).map(([k]) => k);
      if (still.length) toast('⚠ ' + t_plural(still), 'error');
    }
  } catch (e) {
    console.warn('[services] check failed', e);
  }
}

function t_plural(list) {
  const names = { youtube: 'YouTube', spotify: 'Spotify', soundcloud: 'SoundCloud', web: 'Deezer' };
  return list.map((k) => names[k] || k).join(', ') + ' — нет ответа';
}

boot();
