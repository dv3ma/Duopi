'use strict';

/**
 * Отдельный бот поддержки duopi — @duopisupport_bot.
 *
 * Общий бот (lib/telegram.js) остаётся пультом и входом в приложение;
 * сюда пишут, если что-то сломалось. Пользователь выбирает тему,
 * описывает проблему словами — обращение уходит разработчику, а его
 * ответ (реплай на уведомление) возвращается пользователю в этот чат.
 *
 * Входа и управления плеером здесь нет: это почтовый ящик, а не пульт.
 * Работает на long-polling, как lib/telegram.js, со своими токеном
 * и поллером — чтобы не пересекаться с общим ботом.
 */

const { request } = require('./util');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Разработчик: обращения уходят только ему, отвечает только он. */
const SUPPORT_OWNER = 8659214827;

/** Темы обращения: ключ → подпись для уведомления. */
const CATS = {
  audio: '🎵 Не играет музыка',
  device: '📱 Проблема с устройством',
  other: '⚙️ Другое',
};

const HTML_ENT = { '&': 'amp', '<': 'lt', '>': 'gt' };
const escape = (s) => String(s == null ? '' : s).replace(/[&<>]/g, (ch) => `&${HTML_ENT[ch]};`);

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

class SupportBot {
  constructor() {
    this.token = '';
    this.bot = null;
    this.running = false;
    this.offset = 0;
    this.gen = 0;
    this.abort = null;
    this.lastError = null;
    this.conflicts = 0;
    this.threads = new Map(); // id уведомления разработчику → chatId пользователя
    this.pending = new Map(); // chatId → ключ темы: ждём текст обращения
  }

  async api(method, params = {}, timeout = 40000) {
    return tgApi(this.token, method, params, timeout, this.abort ? this.abort.signal : undefined);
  }

  /** Поднять бота: getMe → хвост старых обновлений → поллинг. */
  async start(token) {
    this.stop();
    const gen = ++this.gen;
    this.abort = new AbortController();
    this.token = String(token || '').trim();
    if (!/^\d+:[A-Za-z0-9_-]+$/.test(this.token)) throw new Error('Неверный формат токена бота');

    const me = await this.api('getMe', {}, 15000);
    this.bot = me;
    this.running = true;
    this.offset = 0;
    this.lastError = null;
    this.conflicts = 0;

    // старые обновления подтверждаем и забываем: их реплей при рестарте
    // порождал бы ложные «обращения». Свежие (< 1 мин) обрабатываем.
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
        break;
      } catch (e) {
        if (attempt === 2 || !/409/.test(String(e.code) + String(e.message))) break;
        await sleep(700);
      }
    }
    for (const u of fresh) {
      if (u.message) this.#onMessage(u.message).catch((e) => console.warn('[sup] message:', e.message));
      else if (u.callback_query) this.#onCallback(u.callback_query);
    }
    this.#poll(gen);
    return { username: me.username || '', botName: me.first_name || 'Support' };
  }

  stop() {
    this.running = false;
    this.gen++;
    try {
      if (this.abort) this.abort.abort();
    } catch {}
    this.abort = null;
  }

  status() {
    return { connected: !!this.bot && this.running, username: this.bot?.username || '', error: this.lastError };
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
          if (u.message) this.#onMessage(u.message).catch((e) => console.warn('[sup] message:', e.message));
          else if (u.callback_query) this.#onCallback(u.callback_query);
        }
        this.conflicts = 0;
        this.lastError = null;
      } catch (e) {
        if (gen !== this.gen) return;
        this.lastError = e.message;
        const conflict = /409/.test(String(e.code)) || /409/.test(String(e.message));
        if (conflict) this.conflicts++;
        await sleep(conflict ? 2000 : 3000);
      }
    }
  }

  async #reply(chatId, text, keyboard) {
    try {
      const payload = { chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true };
      if (keyboard && keyboard.length) {
        let rows = keyboard;
        while (rows.length && Array.isArray(rows[0]) && Array.isArray(rows[0][0])) rows = [].concat(...rows);
        payload.reply_markup = { inline_keyboard: rows.filter((r) => Array.isArray(r) && r.length) };
      }
      await this.api('sendMessage', payload, 15000);
    } catch (e) {
      console.warn('[sup] reply failed:', e.message);
    }
  }

  /* ─────────────── темы ─────────────── */

  #kbTopics() {
    return [
      [{ text: CATS.audio, callback_data: 'topic:audio' }],
      [{ text: CATS.device, callback_data: 'topic:device' }],
      [{ text: CATS.other, callback_data: 'topic:other' }],
    ];
  }

  #kbAfter() {
    return [
      [{ text: '🆘 Написать ещё', callback_data: 'topic:again' }],
      [{ text: '🎵 К пульту duopi', url: 'https://t.me/duopimusic_bot' }],
    ];
  }

  #greeting() {
    return (
      '<b>Поддержка Duopi</b>\n\n' +
      'Выберите тему, а затем опишите проблему словами.\n' +
      'Обращение уйдёт разработчику, и ответ придёт в этот чат.\n\n' +
      'Пульт и вход в приложение — в @duopimusic_bot.'
    );
  }

  async #onCallback(q) {
    const chatId = q.message?.chat?.id;
    const data = String(q.data || '');
    this.api('answerCallbackQuery', { callback_query_id: q.id }, 10000).catch(() => {});
    if (!chatId) return;
    const [, key] = data.split(':');
    if (key === 'again') {
      this.pending.delete(chatId);
      await this.#reply(chatId, 'Выберите тему обращения:', this.#kbTopics());
      return;
    }
    if (!CATS[key]) return;
    this.pending.set(chatId, key);
    await this.#reply(
      chatId,
      `<b>${escape(CATS[key])}</b>\n\nОпишите проблему одним сообщением — что происходит, что вы уже пробовали.`
    );
  }

  async #onMessage(msg) {
    const chatId = msg.chat?.id;
    if (!chatId || !msg.text) return;
    const text = String(msg.text).trim();

    // ответ разработчика: реплай на уведомление об обращении
    if (Number(chatId) === SUPPORT_OWNER) {
      if (/^\/?(close|закрыть)$/i.test(text)) {
        const key = Number(msg.reply_to_message?.message_id);
        if (this.threads.has(key)) {
          this.threads.delete(key);
          this.pending.clear();
          await this.#reply(chatId, 'Обращение закрыто.');
        } else {
          this.#reply(chatId, 'Нет открытого обращения для закрытия.').catch(() => {});
        }
        return;
      }
      const rep = msg.reply_to_message;
      const uid = rep && this.threads.get(Number(rep.message_id));
      if (uid) {
        await this.#reply(uid, `<b>Поддержка Duopi</b>\n\n${escape(text)}`, this.#kbAfter());
        this.api('sendMessage', { chat_id: chatId, text: '✓ Доставлено пользователю.' }, 15000).catch(() => {});
        return;
      }
      this.#reply(
        chatId,
        '<b>Поддержка Duopi</b>\n\nОбращения приходят сюда автоматически. ' +
          'Ответьте реплаем на уведомление, чтобы написать пользователю. ' +
          'Закрыть обращение — ответ «закрыть» на то же уведомление.',
        [[{ text: 'Открыть пульт', url: 'https://t.me/duopimusic_bot' }]]
      ).catch(() => {});
      return;
    }

    // /start — приветствие и темы
    if (/^\/(start|help)\b/i.test(text)) {
      this.pending.delete(chatId);
      await this.#reply(chatId, this.#greeting(), this.#kbTopics());
      return;
    }

    const cat = this.pending.get(chatId);
    if (!cat) {
      await this.#reply(chatId, 'Сначала выберите тему обращения 👇', this.#kbTopics());
      return;
    }
    this.pending.delete(chatId);
    await this.#forward(chatId, cat, text, msg.from);
  }

  /** Обращение пользователя → разработчику */
  async #forward(chatId, cat, text, from) {
    const who = from?.username ? '@' + from.username : from?.first_name || String(chatId);
    const body =
      '<b>🆘 Обращение в поддержку</b>\n' +
      `Тема: <b>${escape(CATS[cat] || cat)}</b>\n` +
      `От: ${escape(who)} · id <code>${chatId}</code>\n\n` +
      `${escape(text)}\n\n` +
      '<i>Ответьте на это сообщение, чтобы написать пользователю. ' +
      '«закрыть» — закрыть обращение.</i>';
    try {
      const res = await this.api(
        'sendMessage',
        { chat_id: SUPPORT_OWNER, text: body, parse_mode: 'HTML', disable_web_page_preview: true },
        15000
      );
      if (res && res.message_id) this.threads.set(Number(res.message_id), chatId);
      await this.#reply(
        chatId,
        '✓ Обращение отправлено в поддержку Duopi.\nОтвет придёт сюда, как только его напишут.',
        this.#kbAfter()
      );
    } catch (e) {
      console.warn('[sup] forward:', e.message);
      await this.#reply(
        chatId,
        'Не получилось отправить обращение — попробуйте позже.',
        [[{ text: 'Повторить', callback_data: `topic:${cat}` }]]
      );
    }
  }
}

module.exports = { SupportBot, tgApi, SUPPORT_OWNER, CATS };
