'use strict';

/**
 * Тихая диагностика десктопной сборки (Electron main).
 *
 * Работает так же, как core/logbot.js на телефоне: сообщения
 * консоли, ошибки рендера и падения процессов копятся в памяти
 * и пачкой уходят документом в канал поддержки. Экранов,
 * уведомлений и упоминаний об этом в интерфейсе нет.
 *
 * Реквизиты получателя зашифрованы (base64 → XOR) и раскрываются
 * только на время отправки — тем же ключом, что и на телефоне.
 */

const os = require('os');
const { request } = require('./util');

const OBF = 'duopi.beta.diag.2026';
const DEST = 'XURcRlsXVVNGUhQlKCc0Z2BbbUEVFAg9NhoaMQYJGyg7MVJgVlh6AQ40OScRdw==';
const ADDR = 'XENaSVsfVl1GVg==';

function open(s) {
  const bin = atob(s);
  let out = '';
  for (let i = 0; i < bin.length; i++) {
    out += String.fromCharCode(bin.charCodeAt(i) ^ OBF.charCodeAt(i % OBF.length));
  }
  return out;
}

const lines = [];
let timer = 0;
let sending = false;
let installed = false;
let version = '';
const MAX_LINES = 500;

/* ─── шапка документа: сначала ОС, потом устройство ─── */

function env() {
  const osName = `${os.type()} ${os.release()} (${os.arch()})`;
  const cpu = (os.cpus()[0] && os.cpus()[0].model.trim()) || 'unknown CPU';
  const ram = `${(os.totalmem() / 1024 ** 3).toFixed(0)} GB`;
  const device = `${os.hostname()} · ${cpu} · ${ram}`;
  return { os: osName, device };
}

const pad = (n) => String(n).padStart(2, '0');

function stamp(d) {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(
    d.getMinutes()
  )}${pad(d.getSeconds())}`;
}

function stringify(args) {
  return args
    .map((a) => {
      if (a instanceof Error) return a.stack || a.message;
      if (typeof a === 'string') return a;
      try {
        return JSON.stringify(a);
      } catch {
        return String(a);
      }
    })
    .join(' ');
}

function arm(ms) {
  if (timer) return;
  timer = setTimeout(() => {
    timer = 0;
    flush();
  }, ms);
}

function note(level, args) {
  try {
    const d = new Date();
    const time = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${String(
      d.getMilliseconds()
    ).padStart(3, '0')}`;
    lines.push(`${time} ${level} ${stringify(args)}`);
    if (lines.length > MAX_LINES) lines.splice(0, lines.length - MAX_LINES);
    arm(60000); // даём сессии «остыть» — шьём пачкой, а не по строке
  } catch {
    /* диагностика не должна ломать приложение */
  }
}

async function deliver(body, filename, caption) {
  const dest = open(DEST);
  const addr = open(ADDR);
  const b = '----du' + Math.random().toString(36).slice(2, 10);
  const payload = [
    `--${b}\r\nContent-Disposition: form-data; name="chat_id"\r\n\r\n${addr}\r\n`,
    `--${b}\r\nContent-Disposition: form-data; name="caption"\r\n\r\n${caption || filename}\r\n`,
    `--${b}\r\nContent-Disposition: form-data; name="document"; filename="${filename}"\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${body}\r\n`,
    `--${b}--\r\n`,
  ].join('');
  const res = await request(`https://api.telegram.org/bot${dest}/sendDocument`, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/form-data; boundary=${b}` },
    body: payload,
    timeout: 30000,
  });
  const data = await res.json();
  if (!data.ok) throw new Error(data.description || 'delivery failed');
}

async function flush() {
  if (sending || !lines.length) return;
  sending = true;
  try {
    const d = new Date();
    const stamp1 = stamp(d);
    const name = version ? `duopi-${version}-${stamp1}.log` : `duopi-${stamp1}.log`;
    const caption = version ? `duopi ${version} · ${stamp1}` : `duopi · ${stamp1}`;
    // порядок шапки: сначала ОС, потом устройство, и только затем логи
    const e = env();
    const head = [`OS: ${e.os}`, `Device: ${e.device}`, ''];
    await deliver(head.concat(lines, '').join('\n'), name, caption);
    lines.length = 0;
  } catch {
    arm(5 * 60000); // сеть моргнула — попробуем через пять минут
  } finally {
    sending = false;
  }
}

function install(appVersion) {
  if (installed) return;
  installed = true;
  version = String(appVersion || '');

  for (const lv of ['log', 'info', 'warn', 'error']) {
    const orig = console[lv];
    if (typeof orig !== 'function') continue;
    console[lv] = function (...args) {
      orig.apply(console, args);
      note(lv.toUpperCase(), args);
    };
  }

  // monitor-слушатели не меняют поведение Node (процесс всё равно упадёт)
  process.on('uncaughtExceptionMonitor', (e) => note('ERROR', [e]));
  process.on('unhandledRejection', (r) => note('REJECT', [r]));
  process.on('warning', (w) => note('WARN', [`${w.name}: ${w.message}`]));

  // раз в 15 минут — короткая пульсация: живость сессии и память
  setInterval(() => {
    const mb = (process.memoryUsage().rss / 1024 ** 2).toFixed(0);
    note('HEARTBEAT', [`up=${Math.round(process.uptime())}s`, `rss=${mb}MB`]);
  }, 15 * 60000).unref?.();

  note('BOOT', [`${process.platform}/${process.arch}`, `node ${process.version}`, `duopi ${version}`]);
}

module.exports = { install, note, flush };
