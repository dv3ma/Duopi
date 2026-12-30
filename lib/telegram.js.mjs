'use strict';

/**
 * Telegram-бот duopi: long-polling без внешних зависимостей.
 *
 * Роли:
 *  • вход в приложение — пользователь присылает боту /start <код>;
 *  • управление плеером — кнопками под сообщениями или командами;
 *  • быстрый запуск трека — просто напишите боту название;
 *  • лайки — /like и /likes, синхронизируются с приложением по аккаунту;
 *  • аватарка пользователя — для профиля в приложении.
 */

const { request } = require('./util');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Разработчик duopi: обращения в поддержку приходят только ему,
 * и только его ответ уходит пользователю. Другим отвечать нельзя.
 */
const SUPPORT_OWNER = 8659214827;

/** Вызов метода Bot API по токену (для синхронизации — вне экземпляра бота). */
async function tgApi(token, method, params = {}, timeout = 40000, signal) {
  const url = `https://api.telegram.org/bot${token}/${method}`;
  const res = await request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
    timeout,
    signal,
  });
  const data = await res.json();
  if (!data.ok) {
    const e = new Error(data.description || 'Telegram error ' + res.status);
    e.code = data.error_code;
    throw e;
  }
  return data.result;
}

class TgBot {
  /**
   * onForeignCode(chatId, code, from) — хук «чужого» 6-значного ключа:
   * десктоп через него подтверждает вход телефона из lib/syncstore.
   * loginOnly — телефон: во время попытки входа бот реагирует только на
   * ключ, прочие сообщения игнорируются (управление — только на ПК).
   * devices — управление списком устройств аккаунта (до 8): см. main.js.
   */
  constructor({ onEvent, onForeignCode, devices }) {
    this.onEvent = onEvent || (() => {});
    this.onForeignCode = onForeignCode || null;
    this.devices = devices || null;
    this.token = '';
    this.bot = null;
    this.code = null;
    this.chatId = null;
    this.userId = null;
    this.running = false;
    this.offset = 0;
    this.lastError = null;
    this.pollPromise = null;
    this.gen = 0; // поколение цикла поллинга (защита от двойного поллинга)
    this.deferredGen = null; // отложенный запуск поллинга (вход с телефона)
    this.loginOnly = false; // во время входа с телефона — только ключ
    // одноразовые ключи входа: использованный код сгорает и больше не принимается
    this.usedCodes = new Set();
    this.likes = []; // избранное, привязанное к аккаунту Telegram
    this.awaitQuery = null; // чат ждёт текст запроса (кнопка «Найти трек»)
    this.awaitDevice = null; // чат ждёт код привязки нового устройства
    this.support = new Map(); // chatId → { cat } — открытый диалог поддержки
    this.supportThread = new Map(); // id сообщения разработчика → chatId пользователя
    this.supportUrl = null; // ссылка на отдельного бота поддержки (ставит main.js)
    this.photoCache = new Map(); // userId → data URL аватарки
  }

  /** Случайный 6-значный ключ, ещё не использовавшийся в этой сессии */
  #nextCode() {
    let c;
    do {
      c = String(Math.floor(100000 + Math.random() * 900000));
    } while (this.usedCodes.has(c));
    return c;
  }

  async api(method, params = {}, timeout = 40000) {
    return tgApi(this.token, method, params, timeout, this.abort ? this.abort.signal : undefined);
  }

  async start(token, savedChatId, usedCodes, opts = {}) {
    this.stop();
    const gen = ++this.gen;
    // свой контроллер: stop() обрывает зависший long-poll, иначе он держит
    // слот getUpdates (409 для нового цикла) и отбрасывает входящие сообщения
    this.abort = new AbortController();
    this.conflicts = 0;
    this.token = String(token || '').trim();
    if (!/^\d+:[A-Za-z0-9_-]+$/.test(this.token)) throw new Error('Неверный формат токена бота');
    this.loginOnly = !!opts.loginOnly;

    const me = await this.api('getMe', {}, 15000);
    this.bot = me;
    // восстанавливаем сгоревшие ключи, чтобы повторный вход невозможен и после рестарта
    this.usedCodes = new Set(Array.isArray(usedCodes) ? usedCodes : []);
    this.code = this.#nextCode();
    this.chatId = savedChatId || null;
    this.running = true;
    this.offset = 0;
    this.lastError = null;
    // старые обновления подтверждаем и забываем: их реплей при рестарте
    // порождает ложные ответы («Неверный код», повторные команды) как раз
    // в момент, когда пользователь вводит ключ. Свежие (< 1 мин) — те, что
    // пришли пока приложение перезапускалось, обрабатываем как обычно.
    const fresh = [];
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        for (;;) {
          const batch = await this.api('getUpdates', { offset: 0, limit: 100, timeout: 0 }, 15000);
          if (!Array.isArray(batch) || !batch.length) break;
          this.offset = batch[batch.length - 1].update_id + 1;
          for (const u of batch) {
            const date =
              (u.message && u.message.date) ||
              (u.callback_query && u.callback_query.message && u.callback_query.message.date) ||
              0;
            if (date * 1000 > Date.now() - 60000) fresh.push(u);
          }
          if (batch.length < 100) break;
        }
        break; // хвост подтверждён
      } catch (e) {
        // 409 — другой поллер держит слот: коротко ждём и пробуем снова
        if (attempt === 2 || !/409/.test(String(e.code) + String(e.message))) break;
        await sleep(700);
      }
    }
    for (const u of fresh) {
      if (u.message) this.#onMessage(u.message).catch((e) => console.warn('[tg] message:', e.message));
      else if (u.callback_query) this.#onCallback(u.callback_query);
    }
    // телефон запускает поллинг не сразу: сначала ждёт подтверждения от
    // десктопа через закреплённое сообщение (конфликт 409 не нужен)
    if (opts.deferPolling) this.deferredGen = gen;
    else this.#poll(gen);

    return {
      code: this.code,
      botName: me.first_name || 'Bot',
      username: me.username || '',
    };
  }

  /** Запустить отложенный поллинг (телефон: через паузу, если входа не было). */
  startPolling() {
    const gen = this.deferredGen;
    if (!this.running || gen === null || gen === undefined || gen !== this.gen) return false;
    this.deferredGen = null;
    this.#poll(gen);
    return true;
  }

  stop() {
    this.running = false;
    this.gen++; // старый цикл поллинга перестаёт работать
    // обрываем in-flight long-poll: без этого старый запрос ещё до 25 с
    // держит слот getUpdates, а его обновления отбрасываются молча
    try {
      if (this.abort) this.abort.abort();
    } catch {}
    this.abort = null;
    this.pollPromise = null;
    this.deferredGen = null;
  }

  status() {
    return {
      connected: !!this.bot && this.running,
      botName: this.bot?.first_name || '',
      username: this.bot?.username || '',
      chatId: this.chatId,
      code: this.running ? this.code : null,
      error: this.lastError,
    };
  }

  /** Избранное, привязанное к аккаунту (обновляется из main.js) */
  setLikes(list) {
    this.likes = Array.isArray(list) ? list : [];
  }

  async #poll(gen) {
    while (this.running && gen === this.gen) {
      try {
        const updates = await this.api(
          'getUpdates',
          { offset: this.offset, timeout: 25, allowed_updates: ['message', 'callback_query'] },
          40000
        );
        if (gen !== this.gen) return;
        for (const u of updates) {
          this.offset = u.update_id + 1;
          if (u.message) this.#onMessage(u.message).catch((e) => console.warn('[tg] message:', e.message));
          else if (u.callback_query) this.#onCallback(u.callback_query);
        }
        this.conflicts = 0;
        this.lastError = null;
      } catch (e) {
        if (gen !== this.gen) return;
        this.lastError = e.message;
        const conflict = /409/.test(String(e.code)) || /409/.test(String(e.message));
        if (conflict) {
          // 409 = другой экземпляр бота держит поллинг (вторая копия приложения
          // или телефон). Телефон уступает сразу и ждёт подтверждения через
          // getChat — иначе он ворует сообщения, и код входа не доходит.
          this.conflicts = (this.conflicts || 0) + 1;
          if (this.loginOnly && this.conflicts >= 2) return;
        }
        // токен отозван / нет сети — тихо повторяем
        await sleep(conflict ? 2000 : 3000);
      }
    }
  }

  async #reply(chatId, text, keyboard) {
    try {
      const payload = { chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true };
      if (keyboard && keyboard.length) {
        // вызовы отдают и готовые строки, и [строки] с лишней вложенностью —
        // приводим к плоскому массиву строк кнопок [[btn, btn], [btn]]
        let rows = keyboard;
        while (rows.length && Array.isArray(rows[0]) && Array.isArray(rows[0][0])) {
          rows = [].concat(...rows);
        }
        payload.reply_markup = { inline_keyboard: rows.filter((r) => Array.isArray(r) && r.length) };
      }
      await this.api('sendMessage', payload, 15000);
    } catch (e) {
      console.warn('[tg] reply failed:', e.message);
    }
  }

  /* ─────────────── поддержка ─────────────── */

  /**
   * Ответ разработчика в обращении: реплай на наше уведомление уходит
   * пользователю. Видит обращения и отвечает на них только SUPPORT_OWNER —
   * ответы остальных чатов в эту ветку не попадают.
   * Возвращает true, если сообщение обработано как ответ поддержки.
   */
  #supportReply(msg, chatId, text) {
    const rep = msg.reply_to_message;
    if (!rep || Number(chatId) !== SUPPORT_OWNER) return false;
    const key = Number(rep.message_id);
    const uid = this.supportThread.get(key);
    if (!uid) return false;
    if (/^\/?(close|закрыть)$/i.test(text)) {
      this.supportThread.delete(key);
      this.#reply(chatId, 'Обращение закрыто.');
      return true;
    }
    this.#reply(uid, `<b>Поддержка Duopi</b>\n\n${escape(text)}`, [
      [{ text: '🆘 Написать ещё', callback_data: 'sup:start' }],
      [{ text: '← В меню', callback_data: 'help:main' }],
    ]);
    this.api('sendMessage', { chat_id: chatId, text: '✓ Доставлено пользователю.' }, 15000).catch(() => {});
    return true;
  }

  /** Обращение пользователя → разработчику */
  async #forwardSupport(chatId, cat, text, from) {
    const who = from?.username ? '@' + from.username : from?.first_name || String(chatId);
    const body =
      '<b>🆘 Обращение в поддержку</b>\n' +
      `Тема: <b>${escape(cat)}</b>\n` +
      `От: ${escape(who)} · id <code>${chatId}</code>\n\n` +
      `${escape(text)}\n\n` +
      '<i>Ответьте на это сообщение, чтобы написать пользователю.</i>';
    try {
      const res = await this.api(
        'sendMessage',
        { chat_id: SUPPORT_OWNER, text: body, parse_mode: 'HTML', disable_web_page_preview: true },
        15000
      );
      if (res && res.message_id) this.supportThread.set(Number(res.message_id), chatId);
      await this.#reply(
        chatId,
        '✓ Обращение отправлено в поддержку Duopi.\nОтвет придёт сюда, как только его напишут.',
        [
          [{ text: '🆘 Написать ещё', callback_data: 'sup:start' }],
          [{ text: '← В меню', callback_data: 'help:main' }],
        ]
      );
    } catch (e) {
      console.warn('[tg] support:', e.message);
      await this.#reply(chatId, 'Не получилось отправить обращение — попробуйте позже.', [this.#kbFor(chatId)]);
    }
  }

  /* ─────────────── кнопки ─────────────── */

  #kbMain() {
    const rows = [];
    // отдельный пункт главного экрана — имя этого ПК
    const pc = this.devices?.pcName;
    if (pc) rows.push([{ text: `Компьютер: ${clip(pc, 30)}`, callback_data: 'dev:main' }]);
    rows.push(
      [
        { text: 'Сейчас играет', callback_data: 'cmd:now' },
        { text: 'Найти трек', callback_data: 'search:ask' },
      ],
      [
        { text: 'Пауза', callback_data: 'cmd:pause' },
        { text: 'Продолжить', callback_data: 'cmd:resume' },
        { text: 'Далее', callback_data: 'cmd:next' },
      ],
      [
        { text: '−10%', callback_data: 'vol:down' },
        { text: '+10%', callback_data: 'vol:up' },
        { text: '♥ Лайк', callback_data: 'like:toggle' },
      ],
      [
        { text: '♥ Любимые треки', callback_data: 'likes:list' },
        { text: 'Как пользоваться', callback_data: 'help:open' },
      ],
      [this.#kbSupport()]
    );
    return rows;
  }

  /** Привязан ли чат к аккаунту (или это разработчик) */
  #isOwner(chatId) {
    return (
      Number(chatId) === SUPPORT_OWNER || (!!this.chatId && Number(chatId) === Number(this.chatId))
    );
  }

  /** Ссылка на отдельного бота поддержки — ставит main.js после его запуска */
  setSupportUrl(url) {
    this.supportUrl = String(url || '').trim() || null;
  }

  /**
   * Кнопка «Поддержка»: пока отдельный бот поднят — ссылка на него,
   * иначе привычный диалог внутри общего бота (фолбэк).
   */
  #kbSupport() {
    return this.supportUrl
      ? [{ text: '🆘 Поддержка', url: this.supportUrl }]
      : [{ text: '🆘 Поддержка', callback_data: 'sup:start' }];
  }

  /**
   * Гостевое меню для чужих аккаунтов: без строки «Компьютер: …» (не показываем
   * имя ПК чужим) и без кнопок управления — нажимать их всё равно нельзя.
   */
  #kbGuest() {
    return [
      [{ text: 'Как пользоваться', callback_data: 'help:open' }],
      [this.#kbSupport()],
    ];
  }

  /** Клавиатура по чату: владельцу — пульт, остальным — только справка. */
  #kbFor(chatId) {
    return this.#isOwner(chatId) ? this.#kbMain() : this.#kbGuest();
  }

  /** Темы обращения в поддержку */
  #kbSupportCats() {
    return [
      [{ text: '🎵 Не играет музыка', callback_data: 'sup:audio' }],
      [{ text: '📱 Проблема с устройством', callback_data: 'sup:device' }],
      [{ text: '⚙️ Другое', callback_data: 'sup:other' }],
      [{ text: '← Отмена', callback_data: 'sup:cancel' }],
    ];
  }

  #kbVolume() {
    return [
      [
        { text: '−10%', callback_data: 'vol:down' },
        { text: '50%', callback_data: 'vol:50' },
        { text: '+10%', callback_data: 'vol:up' },
      ],
      [{ text: '← Назад', callback_data: 'help:main' }],
    ];
  }

  /* ─────────────── устройства аккаунта (до 8) ─────────────── */

  #devList() {
    const l = this.devices?.list?.();
    return Array.isArray(l) ? l : [];
  }

  #devActiveId() {
    const d = this.devices;
    if (!d) return '';
    return d.active() || d.selfId || '';
  }

  #devActiveName() {
    const d = this.devices;
    if (!d) return '';
    const id = this.#devActiveId();
    const dev = this.#devList().find((x) => x.id === id);
    return (dev && dev.name) || d.pcName || '';
  }

  #devScreenText() {
    const d = this.devices;
    const list = this.#devList();
    // этот ПК виртуальный (всегда хост бота) — считаем его в общем числе,
    // иначе список показывает ПК, а счётчик пишет «0»
    const selfCount = d?.selfId && !list.some((x) => x.id === d.selfId) ? 1 : 0;
    return (
      `<b>${escape(d.pcName || 'Компьютер')}</b>\n` +
      `Управляет: <b>${escape(this.#devActiveName() || '—')}</b>\n` +
      `Устройств: ${list.length + selfCount} из 8\n\n` +
      'Нажмите устройство в списке, чтобы переключить управление на него.'
    );
  }

  /** Экран устройств: ПК отдельным пунктом + список + добавление. */
  #kbDevices() {
    const d = this.devices;
    const rows = [];
    const active = this.#devActiveId();
    const self = d?.selfId
      ? [{ id: d.selfId, name: d.pcName || 'Компьютер', kind: 'pc', self: true }]
      : [];
    const list = [...self, ...this.#devList().filter((x) => x.id !== d?.selfId)].slice(0, 8);
    for (const dev of list) {
      const mark = dev.id === active ? '✓ ' : '';
      const kind = dev.self ? 'ПК' : dev.kind === 'phone' ? 'Телефон' : 'ПК';
      rows.push([{ text: `${mark}${kind} · ${clip(dev.name, 26)}`, callback_data: `dev:pick:${dev.id}` }]);
    }
    rows.push([{ text: '+ Добавить устройство', callback_data: 'dev:add' }]);
    rows.push([
      { text: 'Настройки', callback_data: 'dev:settings' },
      { text: '← Назад', callback_data: 'help:main' },
    ]);
    return rows;
  }

  /** Настройки устройств: только удаление (после — устройством не управляют). */
  #kbDevSettings() {
    const d = this.devices;
    const list = this.#devList().filter((x) => x.id !== d?.selfId);
    const rows = [];
    if (!list.length && !d?.selfId) rows.push([{ text: 'Список пуст', callback_data: 'dev:none' }]);
    for (const dev of list.slice(0, 7)) {
      rows.push([{ text: `Удалить: ${clip(dev.name, 30)}`, callback_data: `dev:del:${dev.id}` }]);
    }
    // этот ПК — виртуальный хост бота: удалить = отвязать аккаунт на нём
    if (d?.selfId) {
      rows.push([{ text: `Отвязать ПК: ${clip(d.pcName || 'Компьютер', 26)}`, callback_data: `dev:del:${d.selfId}` }]);
    }
    rows.push([{ text: '← Назад', callback_data: 'dev:main' }]);
    return rows;
  }

  /* ─────────────── нажатия на кнопки ─────────────── */

  #onCallback(q) {
    const chatId = q.message?.chat?.id || this.chatId;
    const data = String(q.data || '');
    // телефон во время входа кнопки не обрабатывает — управление только на ПК
    if (this.loginOnly) {
      this.api('answerCallbackQuery', { callback_query_id: q.id }, 10000).catch(() => {});
      return;
    }

    // ——— авторизация: пультом владеет только привязанный аккаунт ———
    // общий бот отвечает всем чатам, поэтому чужие аккаунты не должны
    // управлять устройством (поддержка и справка — доступны всем)
    const owner = this.#isOwner(chatId);
    const kind0 = data.split(':')[0];
    const free = kind0 === 'sup' || kind0 === 'help';
    if (!owner && !free) {
      this.api(
        'answerCallbackQuery',
        { callback_query_id: q.id, text: '⛔ Устройство привязано к другому аккаунту Telegram.' },
        10000
      ).catch(() => {});
      return;
    }
    // отвечаем на нажатие, чтобы на кнопке не крутился часик
    this.api('answerCallbackQuery', { callback_query_id: q.id }, 10000).catch(() => {});

    const [kind, arg] = data.split(':');
    switch (kind) {
      case 'dev': {
        const parts = data.split(':');
        const sub = parts[1];
        const id = parts[2] || '';
        const d = this.devices;
        if (!d) {
          this.#reply(chatId, this.#helpShort(), [this.#kbMain()]);
          return;
        }
        if (sub === 'main') {
          this.awaitDevice = null;
          this.#reply(chatId, this.#devScreenText(), [this.#kbDevices()]);
          return;
        }
        if (sub === 'pick') {
          if (id === d.selfId) d.setActive('');
          else if (d.list().some((x) => x.id === id)) d.setActive(id);
          this.#reply(chatId, `Управляет: <b>${escape(this.#devActiveName() || '—')}</b>`, [this.#kbDevices()]);
          return;
        }
        if (sub === 'add') {
          this.awaitDevice = chatId;
          this.#reply(
            chatId,
            'Код привязки: откройте duopi на нужном устройстве → Настройки → Telegram → ' +
              '«Код привязки устройства» и пришлите сюда 6 цифр.',
            [{ text: '← Отмена', callback_data: 'dev:main' }]
          );
          return;
        }
        if (sub === 'settings') {
          this.#reply(
            chatId,
            'Настройки устройств. Удалённое устройство перестаёт управляться ботом.',
            [this.#kbDevSettings()]
          );
          return;
        }
        if (sub === 'del') {
          // этот ПК — виртуальный: удаление = отвязка аккаунта на нём
          if (id === d.selfId) {
            this.#reply(
              chatId,
              `Отвязать «<b>${escape(d.pcName || 'Компьютер')}</b>» от аккаунта? ` +
                'Бот перестанет отвечать с этого ПК — подключить его снова можно в приложении («Войти через бота»).',
              [
                [
                  { text: 'Отвязать', callback_data: 'dev:unlink' },
                  { text: 'Отмена', callback_data: 'dev:settings' },
                ],
              ]
            );
            return;
          }
          const dev = d.list().find((x) => x.id === id);
          if (!dev) {
            this.#reply(chatId, 'Устройство уже удалено.', [this.#kbDevSettings()]);
            return;
          }
          this.#reply(
            chatId,
            `Удалить «<b>${escape(dev.name)}</b>»? После этого бот не сможет им управлять.`,
            [
              [
                { text: 'Удалить', callback_data: `dev:del2:${id}` },
                { text: 'Отмена', callback_data: 'dev:settings' },
              ],
            ]
          );
          return;
        }
        if (sub === 'unlink') {
          try {
            d.unlinkSelf?.();
          } catch (e) {
            console.warn('[tg] unlink self:', e.message);
          }
          this.#reply(
            chatId,
            '✓ ПК отвязан от аккаунта. Войти снова: откройте duopi → Настройки → Telegram → «Войти через бота».',
            [this.#kbMain()]
          );
          return;
        }
        if (sub === 'del2') {
          const name = d.remove(id);
          if (d.active() === id) d.setActive('');
          this.#reply(
            chatId,
            name ? `Удалено: <b>${escape(name)}</b>` : 'Устройство уже удалено.',
            [this.#kbDevSettings()]
          );
          return;
        }
        this.#reply(chatId, this.#devScreenText(), [this.#kbDevices()]);
        return;
      }
      case 'cmd':
        this.onEvent({ type: 'control', action: arg, chatId });
        return;
      case 'vol': {
        if (arg === 'up' || arg === 'down') {
          this.onEvent({ type: 'volume-delta', delta: arg === 'up' ? 10 : -10, chatId });
          this.#reply(chatId, arg === 'up' ? 'Громкость +10%' : 'Громкость −10%', [this.#kbVolume()]);
        } else {
          const v = parseInt(arg, 10);
          if (Number.isFinite(v)) this.onEvent({ type: 'volume', value: Math.max(0, Math.min(100, v)), chatId });
          this.#reply(chatId, `Громкость ${Math.max(0, Math.min(100, v))}%`, [this.#kbVolume()]);
        }
        return;
      }
      case 'search':
        this.awaitQuery = chatId;
        this.#reply(chatId, 'Пришлите название трека или исполнителя — я включу его в приложении.');
        return;
      case 'like':
        this.onEvent({ type: 'like-toggle', chatId });
        return;
      case 'likes': {
        const [, sub, numStr] = data.split(':');
        const num = parseInt(numStr, 10);
        if (sub === 'play') {
          const tr = this.likes[num];
          if (!tr) {
            this.#reply(chatId, 'Список устарел — откройте «♥ Любимые» заново.', [this.#kbMain()]);
            return;
          }
          this.onEvent({ type: 'play-fav', uid: tr.uid, chatId });
          this.#reply(
            chatId,
            `▶ Включаю <b>${escape(tr.title)}</b>${tr.artist ? ' — ' + escape(tr.artist) : ''}`,
            [this.#kbMain()]
          );
          return;
        }
        if (sub === 'del') {
          const tr = this.likes[num];
          if (tr) {
            this.likes.splice(num, 1);
            this.onEvent({ type: 'unfav', uid: tr.uid, chatId });
          }
          this.#sendLikes(chatId, q.message?.message_id, Math.floor((num || 0) / 6));
          return;
        }
        if (sub === 'page') {
          this.#sendLikes(chatId, q.message?.message_id, num || 0);
          return;
        }
        this.#sendLikes(chatId, q.message?.message_id, 0);
        return;
      }
      case 'sup': {
        const sub = data.split(':')[1] || '';
        if (sub === 'cancel') {
          this.support.delete(chatId);
          this.#reply(chatId, 'Отменил. Если понадобится — кнопка «🆘 Поддержка» в меню.', [this.#kbFor(chatId)]);
          return;
        }
        if (sub === 'start') {
          // отдельный бот поддержки поднят — ведём туда ссылкой
          if (this.supportUrl) {
            this.#reply(
              chatId,
              'Поддержка переехала в отдельный бот — там удобнее описывать проблемы и получать ответы.',
              [[{ text: '🆘 Написать в поддержку', url: this.supportUrl }]]
            );
            return;
          }
          this.support.set(chatId, { cat: '' });
          this.#reply(
            chatId,
            '<b>Поддержка Duopi</b>\n\nВыберите тему, а затем опишите проблему словами. ' +
              'Обращение уйдёт разработчику, и ответ придёт в этот чат.',
            this.#kbSupportCats()
          );
          return;
        }
        const cats = {
          audio: '🎵 Не играет музыка',
          device: '📱 Проблема с устройством',
          other: '⚙️ Другое',
        };
        this.support.set(chatId, { cat: cats[sub] || cats.other });
        this.#reply(
          chatId,
          `Тема: <b>${escape(cats[sub] || cats.other)}</b>\n\n` +
            'Опишите проблему: что именно происходит, на каком устройстве и что вы уже пробовали.',
          [[{ text: '← Отмена', callback_data: 'sup:cancel' }]]
        );
        return;
      }
      case 'help': {
        // чужому аккаунту — без пульта: кнопки управления у него не работают
        const kb = this.#kbFor(chatId);
        if (arg === 'volume') {
          this.#reply(
            chatId,
            'Громкость: кнопки ниже или <code>/vol 70</code>',
            this.#isOwner(chatId) ? [this.#kbVolume()] : [kb]
          );
        } else if (arg === 'main') this.#reply(chatId, this.#helpShort(), [kb]);
        else
          this.#reply(
            chatId,
            this.#helpText(),
            this.#isOwner(chatId)
              ? [kb, [{ text: 'Громкость', callback_data: 'help:volume' }]]
              : [kb]
          );
        return;
      }
      default:
        this.#reply(chatId, this.#helpShort(), [this.#kbFor(chatId)]);
    }
  }

  /* ─────────────── тексты ─────────────── */

  #helpText() {
    return (
      '<b>Полная инструкция duopi</b>\n\n' +
      '<b>1. Вход (один раз):</b>\n' +
      '• Откройте приложение duopi на компьютере\n' +
      '• На экране приветствия нажмите <b>«Войти через бота»</b>\n' +
      '• Появится 6-значный ключ — отправьте его мне:\n' +
      '  <code>/start 123456</code>\n' +
      '• Я отвечу «✓ Вход разрешён», приложение продолжит настройку\n' +
      '• Ключ одноразовый: после входа он сгорает, повторно не работает\n\n' +
      '<b>2. Управление плеером:</b>\n' +
      '• Кнопки прямо под этим сообщением — пауза, громкость, лайк\n' +
      '• Просто напишите название трека — я включу его\n\n' +
      '<b>3. Команды:</b>\n' +
      '<code>/play запрос</code> — найти и включить\n' +
      '<code>/now</code> — что играет сейчас\n' +
      '<code>/pause</code> · <code>/resume</code> · <code>/next</code> · <code>/prev</code>\n' +
      '<code>/vol 70</code> — громкость\n' +
      '<code>/like</code> — поставить/снять ♥ с текущего трека\n' +
      '<code>/likes</code> — любимые треки: включить или убрать кнопками\n' +
      '<code>/help</code> — эта справка\n\n' +
      '♥ <b>Лайки синхронизированы</b> с аккаунтом: зайдите с другого устройства под тем же аккаунтом — любимые треки те же.'
    );
  }

  #helpShort() {
    return (
      'Я — пульт <b>duopi</b>. Нажмите кнопки ниже или напишите название трека.\n\n' +
      '<code>/play запрос</code> · <code>/now</code> · <code>/pause</code> · <code>/resume</code>\n' +
      '<code>/next</code> · <code>/prev</code> · <code>/vol 70</code> · <code>/like</code> · <code>/likes</code>\n' +
      '<code>/help</code> — полная инструкция'
    );
  }

  /** Страница любимых треков: текст + кнопки ▶ включить / ✗ убрать / листать */
  #likesPage(page = 0) {
    const per = 6;
    const total = this.likes.length;
    const pages = Math.max(1, Math.ceil(total / per));
    const p = Math.min(Math.max(0, page), pages - 1);
    const slice = this.likes.slice(p * per, p * per + per);
    const text = total
      ? `♥ <b>Любимые треки (${total})</b> — страница ${p + 1}/${pages}\n\n` +
        slice
          .map((t, i) => `${p * per + i + 1}. <b>${escape(t.title)}</b>${t.artist ? ' — ' + escape(t.artist) : ''}`)
          .join('\n') +
        '\n\n▶ — включить, ✗ — убрать из любимых'
      : '♥ Список любимых треков пуст.\nПоставьте лайк в приложении или командой <code>/like</code>.';
    const rows = [];
    slice.forEach((t, i) => {
      const idx = p * per + i;
      rows.push([
        { text: `▶ ${idx + 1}. ${clip(t.title, 26)}`, callback_data: `likes:play:${idx}` },
        { text: '✗', callback_data: `likes:del:${idx}` },
      ]);
    });
    if (pages > 1) {
      rows.push([
        { text: '←', callback_data: `likes:page:${p - 1 < 0 ? pages - 1 : p - 1}` },
        { text: `${p + 1}/${pages}`, callback_data: `likes:page:${p}` },
        { text: '→', callback_data: `likes:page:${p + 1 >= pages ? 0 : p + 1}` },
      ]);
    }
    rows.push([
      { text: 'Найти трек', callback_data: 'search:ask' },
      { text: 'Пульт', callback_data: 'help:main' },
    ]);
    return { text, rows };
  }

  /** Показать список любимых: редактируем старое сообщение или шлём новое */
  async #sendLikes(chatId, messageId, page = 0) {
    try {
      const { text, rows } = this.#likesPage(page);
      if (messageId) {
        try {
          await this.api(
            'editMessageText',
            {
              chat_id: chatId,
              message_id: messageId,
              text,
              parse_mode: 'HTML',
              disable_web_page_preview: true,
              reply_markup: { inline_keyboard: rows },
            },
            15000
          );
          return;
        } catch (e) {
          if (/not modified/i.test(e.message)) return; // содержимое то же — ок
          // сообщение устарело или недоступно — шлём новое
        }
      }
      await this.#reply(chatId, text, rows);
    } catch (e) {
      console.warn('[tg] likes:', e.message);
    }
  }

  async #onMessage(msg) {
    const chatId = msg.chat?.id;
    const from = msg.from || {};
    const text = (msg.text || '').trim();
    if (!chatId || !text) return;

    // ——— вход в приложение по одноразовому коду ———
    // принимаем и /start 123456, и /start_123456, и просто 123456,
    // и код в кавычах/пробелах («123456», скопировано из приложения)
    const codeMatch =
      text.match(/^(?:\/start|\/login|\/duopi)[_\s]*(\d{6})?$/i) ||
      text.match(/^(?:код|code|pin)?[\s:=-]*["'«»„”’`]?(\d{6})["'«»„”’`]?[\s.,;!?]*$/i) ||
      text.match(/^(\d{6})$/);
    // телефон во время попытки входа реагирует только на ключ —
    // управление и поиск через бота работают только на компьютере
    if (this.loginOnly && !(codeMatch && codeMatch[1])) return;

    // ——— ответ разработчика в обращении поддержки ———
    if (this.#supportReply(msg, chatId, text)) return;

    // ——— открытый диалог поддержки: обычный текст = описание проблемы ———
    const supNow = this.support.get(chatId);
    if (supNow && supNow.cat && !text.startsWith('/')) {
      this.support.delete(chatId);
      await this.#forwardSupport(chatId, supNow.cat, text, from);
      return;
    }

    // ——— авторизация: чужой аккаунт не управляет устройством ———
    // общий бот видят все: вход по коду и справка доступны всем,
    // плеер, поиск и настройки — только привязанному аккаунту
    const isOwner = this.#isOwner(chatId);
    if (!isOwner) {
      const allowed = !!codeMatch || /^\/(?:start|help|help_duopi|duopi)\b/i.test(text);
      if (!allowed) {
        this.#reply(
          chatId,
          this.chatId
            ? '⛔ Устройство привязано к другому аккаунту Telegram. Управлять им может только владелец.'
            : '⛔ Устройство не подключено. Войдите через приложение: Настройки → Telegram → «Войти через бота».'
        );
        return;
      }
    }

    // ——— привязка нового устройства по 6-значному коду ———
    if (this.awaitDevice === chatId) {
      const devCode = (text.match(/^(\d{6})$/) || [])[1];
      this.awaitDevice = null;
      if (!devCode) {
        this.#reply(chatId, 'Нужны 6 цифр кода привязки.', [{ text: '← Отмена', callback_data: 'dev:main' }]);
        return;
      }
      let dev = null;
      if (this.devices?.verifyCode) {
        try {
          dev = await this.devices.verifyCode(devCode);
        } catch (e) {
          console.warn('[tg] device code:', e.message);
        }
      }
      if (!dev) {
        this.#reply(
          chatId,
          'Код не найден или истёк (действует 15 минут). Откройте duopi на устройстве → Настройки → ' +
            'Telegram → «Код привязки устройства» и пришлите код заново.',
          [{ text: '← Назад', callback_data: 'dev:main' }]
        );
        return;
      }
      const res = (await this.devices.add(dev)) || { ok: true };
      if (!res.ok) {
        this.#reply(chatId, res.error || 'Нельзя добавить устройство.', [this.#kbMain()]);
        return;
      }
      this.#reply(
        chatId,
        `Добавлено: <b>${escape(dev.name)}</b>. Бот теперь умеет управлять этим устройством.`,
        [this.#kbDevices()]
      );
      return;
    }

    if (codeMatch) {
      const entered = codeMatch[1];
      // этот ключ уже сгорел — повторный вход им невозможен
      if (entered && this.usedCodes.has(entered)) {
        this.#reply(
          chatId,
          '✗ <b>Код уже использован.</b>\nОдин ключ действует только один раз.\n' +
            'Откройте duopi и нажмите «Войти через бота», чтобы получить новый.',
          [this.#kbFor(chatId)]
        );
        return;
      }
      if (entered && this.code && entered === this.code) {
        this.chatId = chatId;
        this.userId = from.id || null;
        // ключ сгорает сразу после входа
        this.usedCodes.add(this.code);
        const burned = this.code;
        this.code = null;
        this.onEvent({
          type: 'login',
          code: burned, // отдаём, чтобы приложение запретило этот ключ навсегда
          chatId,
          userId: from.id || null,
          username: from.username || '',
          firstName: from.first_name || '',
          botName: this.bot?.first_name || 'Bot',
        });
        this.#reply(
          chatId,
          `✓ <b>Вход разрешён.</b>\n<b>duopi</b> подключён к @${escape(from.username || '')}.\n\n` +
            'Управляйте плеером кнопками ниже или напишите название трека.\n' +
            'Полная инструкция — кнопка «Как пользоваться».',
          this.#kbMain()
        );
        return;
      }
      // ключ не наш: вдруг это вход с телефона — десктоп сверяет его
      // с pending-ключом в закреплённом сообщении (lib/syncstore)
      if (entered && this.onForeignCode) {
        let login = null;
        try {
          login = await this.onForeignCode(chatId, entered, from);
        } catch (e) {
          console.warn('[tg] foreign code:', e.message);
        }
        if (login) {
          // телефон вошёл в аккаунт — сразу в список устройств (до 8)
          if (login.device && this.devices?.add) {
            try {
              await this.devices.add(login.device);
            } catch (e) {
              console.warn('[tg] add login device:', e.message);
            }
          }
          this.#reply(
            chatId,
            '✓ <b>Вход разрешён.</b>\nТелефон подключён к аккаунту: избранное синхронизируется между устройствами.',
            [this.#kbFor(chatId)]
          );
          return;
        }
      }
      if (entered) {
        // на телефоне (loginOnly) чужой ключ молча пропускаем — его ждёт
        // другой экземпляр бота, ложное «Неверный код» сбивает вход
        if (this.loginOnly) return;
        this.#reply(chatId, '✗ Неверный код. Проверьте цифры в приложении и попробуйте ещё раз.');
        return;
      }
    }

    // после нажатия кнопки «Найти трек» обычный текст = запрос на воспроизведение
    if (!text.startsWith('/') && this.awaitQuery === chatId) {
      this.awaitQuery = null;
      this.onEvent({ type: 'query', text, chatId });
      this.#reply(chatId, `♪ Включаю «${escape(text)}»…`, [this.#kbMain()]);
      return;
    }

    const [cmd, ...rest] = text.replace(/^\//, '').split(/\s+/);
    const arg = rest.join(' ').trim();
    const c = (cmd || '').toLowerCase();

    switch (c) {
      case 'start':
      case 'help':
      case 'help_duopi': {
        const kb = this.#kbFor(chatId);
        this.#reply(
          chatId,
          this.#helpText(),
          this.#isOwner(chatId)
            ? [kb, [{ text: 'Громкость', callback_data: 'help:volume' }]]
            : [kb]
        );
        return;
      }
      case 'play':
      case 'p':
        this.onEvent({ type: 'query', text: arg || '', chatId });
        this.#reply(chatId, arg ? `⌕ Ищу «${escape(arg)}»…` : 'Что включить? Напишите: /play запрос', [this.#kbMain()]);
        return;
      case 'search':
        this.onEvent({ type: 'query', text: arg, chatId, onlySearch: true });
        this.#reply(chatId, `⌕ Ищу «${escape(arg || '—')}»…`);
        return;
      case 'now':
      case 'current':
        this.onEvent({ type: 'request-now', chatId });
        return;
      case 'like':
        this.onEvent({ type: 'like-toggle', chatId });
        return;
      case 'likes':
        this.#sendLikes(chatId, null, 0);
        return;
      case 'vol':
      case 'volume': {
        const v = parseInt(arg, 10);
        if (Number.isFinite(v)) {
          this.onEvent({ type: 'volume', value: Math.max(0, Math.min(100, v)), chatId });
          this.#reply(chatId, `Громкость ${Math.max(0, Math.min(100, v))}%`, [this.#kbVolume()]);
        } else {
          this.#reply(chatId, 'Укажите громкость: /vol 70', [this.#kbVolume()]);
        }
        return;
      }
      case 'pause':
      case 'resume':
      case 'stop':
      case 'next':
      case 'prev':
      case 'shuffle':
      case 'repeat':
        this.onEvent({ type: 'control', action: c === 'prev' ? 'prev' : c, chatId });
        this.#reply(chatId, `▶ ${c.toUpperCase()}`, [this.#kbMain()]);
        return;
      case 'support':
        // отдельный бот поддержки поднят — ведём туда ссылкой
        if (this.supportUrl) {
          this.#reply(
            chatId,
            'Поддержка переехала в отдельный бот — там удобнее описывать проблемы и получать ответы.',
            [[{ text: '🆘 Написать в поддержку', url: this.supportUrl }]]
          );
          return;
        }
        this.support.set(chatId, { cat: '' });
        this.#reply(
          chatId,
          '<b>Поддержка Duopi</b>\n\nВыберите тему, а затем опишите проблему словами. ' +
            'Обращение уйдёт разработчику, и ответ придёт в этот чат.',
          this.#kbSupportCats()
        );
        return;
      default:
        // обычный текст → поиск и запуск
        this.onEvent({ type: 'query', text, chatId });
        this.#reply(chatId, `♪ Включаю «${escape(text)}»…`, [this.#kbMain()]);
    }
  }

  /**
   * Аватарка пользователя (Telegram) как data URL.
   * Нужна приложению для профиля; кэшируется на время сессии.
   */
  async profilePhoto(userId) {
    if (!userId) return null;
    if (this.photoCache.has(userId)) return this.photoCache.get(userId);
    try {
      const list = await this.api('getUserProfilePhotos', { user_id: userId, limit: 1 }, 15000);
      const sizes = list?.photos?.[0];
      if (!sizes || !sizes.length) {
        this.photoCache.set(userId, null);
        return null;
      }
      // размеры отданы по возрастанию — берём самый крупный
      const best = sizes[sizes.length - 1];
      const file = await this.api('getFile', { file_id: best.file_id }, 15000);
      if (!file?.file_path) return null;
      const res = await request(`https://api.telegram.org/file/bot${this.token}/${file.file_path}`, { timeout: 20000 });
      const buf = Buffer.from(await res.arrayBuffer());
      const dataUrl = 'data:image/jpeg;base64,' + buf.toString('base64');
      this.photoCache.set(userId, dataUrl);
      return dataUrl;
    } catch (e) {
      console.warn('[tg] profile photo:', e.message);
      return null;
    }
  }

  async notify(text) {
    if (!this.chatId || !this.bot) return;
    await this.#reply(this.chatId, text, [this.#kbMain()]);
  }

  async sendNow(track) {
    if (!this.chatId || !track) return;
    const liked = this.likes.some((x) => x.uid === track.uid);
    await this.#reply(
      this.chatId,
      `Сейчас играет:\n<b>${escape(track.title)}</b>\n<i>${escape(track.artist || '')}</i>\n${liked ? '♥ в любимых' : '—'}`,
      [
        [
          { text: liked ? '♡ Убрать лайк' : '♥ Лайк', callback_data: 'like:toggle' },
          { text: 'Далее', callback_data: 'cmd:next' },
          { text: 'Пауза', callback_data: 'cmd:pause' },
        ],
      ]
    );
  }
}

const HTML_ENT = { '&': 'amp', '<': 'lt', '>': 'gt' };
function escape(s) {
  return String(s).replace(/[&<>]/g, (ch) => `${'&'}${HTML_ENT[ch]};`);
}
/** Обрезка текста кнопки */
function clip(s, n) {
  const str = String(s || '');
  return str.length > n ? str.slice(0, n - 1) + '…' : str;
}

module.exports = { TgBot, tgApi };
