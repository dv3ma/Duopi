'use strict';

/**
 * Локальный веб-сервер для телефона/планшета.
 *
 * Отдаёт интерфейс duopi по локальной сети, чтобы приложение реально
 * открывалось на iPhone/Android в браузере:
 *   • статика src/ + assets/ (мобильная раскладка включается по ширине экрана);
 *   • POST /api/invoke — вызов любого обработчика IPC (таблица IPC_HANDLERS);
 *   • GET  /api/events  — long-poll событий бота (вход, лайки);
 *   • GET  /audio/stream — прокси аудио (тот же audioProxy, что и в приложении).
 *
 * Отвечает по CORS (приложение на телефоне — другой origin); адрес компьютера
 * вводится в приложении один раз, токен не требуется.
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { Readable } = require('node:stream');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.mp3': 'audio/mpeg',
};

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Range, x-token, If-Range',
  'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges',
};

function json(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS });
  res.end(body);
}

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function lanIp() {
  const ifs = os.networkInterfaces();
  const addrs = [];
  for (const name of Object.keys(ifs)) {
    for (const it of ifs[name] || []) {
      if (it.family === 'IPv4' && !it.internal) addrs.push(it.address);
    }
  }
  // сначала домашняя Wi-Fi сеть (роутер), затем прочие; VPN не подходит телефона
  const rank = (a) => {
    if (a.startsWith('192.168.')) return 0;
    if (a.startsWith('10.')) return 1;
    const p = a.split('.');
    if (p[0] === '172' && +p[1] >= 16 && +p[1] <= 31) return 2;
    return 3;
  };
  addrs.sort((a, b) => rank(a) - rank(b));
  return addrs[0] || '127.0.0.1';
}

/** Записать web-Response в node-ответ (включая потоковый body) */
async function writeWebResponse(resp, res) {
  const headers = {};
  resp.headers.forEach((v, k) => {
    headers[k] = v;
  });
  res.writeHead(resp.status, headers);
  if (!resp.body) {
    res.end();
    return;
  }
  try {
    const stream = Readable.fromWeb(resp.body);
    stream.pipe(res);
    stream.on('error', () => res.destroy());
  } catch {
    res.end();
  }
}

function startServer({ rootDir, handlers, tgEvents, audioProxy, token, port = 7391 }) {
  const srcDir = path.join(rootDir, 'src');
  const assetsDir = path.join(rootDir, 'assets');

  const server = http.createServer(async (req, res) => {
    let u;
    try {
      u = new URL(req.url, 'http://local');
    } catch {
      res.writeHead(400).end();
      return;
    }
    const authorized = u.searchParams.get('tok') === token || req.headers['x-token'] === token;

    // ——— CORS preflight (приложение на телефоне — другой origin) ———
    if (req.method === 'OPTIONS') {
      res.writeHead(204, CORS);
      res.end();
      return;
    }

    // ——— API ———
    // доступ только по локальной сети; токен больше не обязателен
    if (u.pathname === '/api/invoke') {
      if (req.method !== 'POST') return json(res, 405, { error: 'POST only' });
      const body = await readBody(req);
      const fn = body && handlers[body.m];
      if (!fn) return json(res, 404, { error: 'no handler ' + (body && body.m) });
      try {
        const out = await fn(null, ...(Array.isArray(body.a) ? body.a : []));
        json(res, 200, out === undefined ? null : out);
      } catch (e) {
        json(res, 500, { error: String((e && e.message) || e) });
      }
      return;
    }

    if (u.pathname === '/api/events') {
      const wait = Math.min(30000, Math.max(0, parseInt(u.searchParams.get('wait'), 10) || 25000));
      try {
        const events = await tgEvents(wait);
        json(res, 200, events);
      } catch (e) {
        json(res, 500, { error: String(e && e.message) });
      }
      return;
    }

    if (u.pathname === '/api/ping') return json(res, 200, { ok: true });

    // ——— аудио-прокси (тот же обработчик, что и в приложении) ———
    if (u.pathname === '/audio/stream') {
      try {
        const headers = new Headers();
        if (req.headers.range) headers.set('Range', String(req.headers.range));
        if (req.headers['if-range']) headers.set('If-Range', String(req.headers['if-range']));
        // audioProxy разбирает URL со схемой duopiaudio:// — переиспользуем его как есть
        const fakeReq = {
          method: req.method,
          url: 'duopiaudio://stream/?' + u.searchParams.toString(),
          headers,
        };
        const resp = await audioProxy(fakeReq);
        await writeWebResponse(resp, res);
      } catch (e) {
        console.warn('[mobile-audio]', e.message);
        if (!res.headersSent) res.writeHead(502).end();
      }
      return;
    }

    // ——— статика ———
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405).end();
      return;
    }
    let rel = decodeURIComponent(u.pathname);
    if (rel === '/' || rel === '/index.html') rel = '/index.html';
    const base = rel.startsWith('/assets/') ? assetsDir : srcDir;
    const clean = rel.startsWith('/assets/') ? rel.slice('/assets'.length) : rel;
    const file = path.normalize(path.join(base, clean));
    if (!file.startsWith(base)) {
      res.writeHead(403).end();
      return;
    }
    fs.readFile(file, (err, data) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('not found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'Cache-Control': 'no-cache',
      });
      res.end(data);
    });
  });

  server.listen(port, '0.0.0.0', () => {
    const ip = lanIp();
    console.log(`[mobile] API готово: http://${ip}:${port} (приложение на телефоне — введите этот адрес)`);
  });
  server.on('error', (e) => console.warn('[mobile] server error:', e.message));

  return server;
}

module.exports = { startServer, lanIp };
