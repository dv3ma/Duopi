'use strict';

/**
 * fetch-совместимая обёртка над node:http/https.
 *
 * Зачем: в Electron флаг `--max-http-header-size` не доходит до Node-стороны,
 * поэтому стандартный fetch (undici) падает с UND_ERR_HEADERS_OVERFLOW на
 * ответах YouTube с толстыми заголовками (через VPN их ещё и раздувают).
 * `http.request` принимает maxHeaderSize ЗА КАЖДЫЙ запрос — здесь он поднят
 * до 4 МиБ, а поведение (redirects, gzip, Response) сохранено как у fetch.
 */

const http = require('node:http');
const https = require('node:https');

const MAX_HEADER_SIZE = 4 * 1024 * 1024;
const MAX_REDIRECTS = 6;
const TIMEOUT = 45000;

function headersToObject(h) {
  const out = {};
  if (!h) return out;
  if (typeof h.forEach === 'function') {
    h.forEach((value, key) => {
      out[String(key).toLowerCase()] = value;
    });
    return out;
  }
  for (const [k, v] of Object.entries(h)) out[String(k).toLowerCase()] = v;
  return out;
}

function once(urlStr, method, headers, body) {
  return new Promise((resolve, reject) => {
    let u;
    try {
      u = new URL(urlStr);
    } catch (e) {
      reject(e);
      return;
    }
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request(
      {
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port || undefined,
        path: u.pathname + u.search,
        method,
        headers,
        maxHeaderSize: MAX_HEADER_SIZE,
        timeout: TIMEOUT,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () =>
          resolve({
            status: res.statusCode,
            statusText: res.statusMessage || '',
            headers: res.headers,
            buf: Buffer.concat(chunks),
          })
        );
        res.on('error', reject);
      }
    );
    req.on('timeout', () => req.destroy(new Error('request timeout')));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function bigFetch(input, init) {
  const isRequest = input && typeof input === 'object' && typeof input.url === 'string';
  let url = isRequest ? input.url : String(input);
  let method = String((init && init.method) || (isRequest && input.method) || 'GET').toUpperCase();
  const headers = headersToObject((init && init.headers) || (isRequest && input.headers));
  // без этого сервер может отдать gzip/br, который здесь никто не распакует
  if (!headers['accept-encoding']) headers['accept-encoding'] = 'identity';

  let body = init && init.body != null ? init.body : null;
  if (body != null && typeof body !== 'string' && !Buffer.isBuffer(body)) {
    // Request.body — это ReadableStream; youtubei.js отдаёт строки, но на всякий случай
    if (typeof body.arrayBuffer === 'function') body = Buffer.from(await body.arrayBuffer());
    else body = String(body);
  }
  if (body != null && !headers['content-length']) {
    headers['content-length'] = String(Buffer.byteLength(body));
  }

  const redirect = (init && init.redirect) || (isRequest && input.redirect) || 'follow';

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const r = await once(url, method, headers, body);
    const loc = r.headers.location;
    if (redirect === 'follow' && loc && r.status >= 300 && r.status < 400) {
      const next = new URL(loc, url).toString();
      const dropBody = r.status === 303 || ((r.status === 301 || r.status === 302) && method !== 'GET' && method !== 'HEAD');
      if (dropBody) {
        method = 'GET';
        body = null;
        delete headers['content-type'];
        delete headers['content-length'];
      }
      url = next;
      continue;
    }

    const respHeaders = new Headers();
    for (const [k, v] of Object.entries(r.headers)) {
      if (Array.isArray(v)) for (const x of v) respHeaders.append(k, x);
      else if (v != null) respHeaders.set(k, String(v));
    }
    const nullBody = r.status === 204 || r.status === 304 || method === 'HEAD';
    const resp = new Response(nullBody ? null : r.buf, {
      status: r.status,
      statusText: r.statusText,
      headers: respHeaders,
    });
    // Response из конструктора не имеет url — нужен youtubei.js для ошибок
    try {
      Object.defineProperty(resp, 'url', { value: url, configurable: true });
    } catch {
      /* ignore */
    }
    return resp;
  }
  throw new Error('too many redirects for ' + url);
}

module.exports = { bigFetch, MAX_HEADER_SIZE };
