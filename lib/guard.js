'use strict';

/**
 * NG Guard — обход браузерной проверки newgrounds.com.
 *
 * С 2026 года NG отдаёт не-браузерам страницу-челлендж («NG Guard»):
 *   1. GET  /_guard/api/v1/challenge  → { algo, bits, payload, sig, params }
 *   2. PoW: argon2id(payload + ':' + nonce, salt = 8 нулей) с ведущими
 *      нулями ≥ bits (алгоритм и параметры — из ответа сервера;
 *      для sha256 — обычный sha256 тех же байтов)
 *   3. POST /_guard/api/v1/verify     → { ok, token, expiresIn }
 *
 * Set-Cookie нет: сервер помечает наш IP решённым на expiresIn секунд,
 * после чего обычные запросы проходят. Окно — 180 c, повторно решаем
 * по факту (новый 403), а не по таймеру.
 *
 * Запросы к NG идут только через ngFetch(): он ловит 403 c NG Guard,
 * решает челлендж (один раз на всех — общий in-flight) и повторяет запрос.
 *
 * Внутри — только Web API (atob/crypto.subtle/Uint8Array): модуль
 * бандлится и в Node (десктоп), и в WebView (телефон).
 */

const { argon2id } = require('hash-wasm');
const { request } = require('./util');

const BASE = 'https://www.newgrounds.com';
const SOLVE_BUDGET_MS = 120000; // потолок на одно решение
const MAX_BITS = 12; // 2^12 × ~30мс ≈ 2 мин — дальше не имеет смысла

const API_HEADERS = {
  Accept: 'application/json, text/plain, */*',
  'Content-Type': 'application/json',
  Origin: BASE,
  Referer: BASE + '/audio/',
};

/** base64url → байты (Web API, работает и в Node, и в браузере) */
function b64urlToBytes(s) {
  const norm = String(s).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(norm + '='.repeat((4 - (norm.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concatBytes(...arrs) {
  let len = 0;
  for (const a of arrs) len += a.length;
  const out = new Uint8Array(len);
  let off = 0;
  for (const a of arrs) {
    out.set(a, off);
    off += a.length;
  }
  return out;
}

/** ведущие нули буфера в битах */
function leadBits(buf) {
  let bits = 0;
  for (const b of buf) {
    if (b === 0) {
      bits += 8;
      continue;
    }
    bits += Math.clz32(b) - 24;
    break;
  }
  return bits;
}

/** запрос с повторами: сеть бывает рвётся (TUN/прокси) */
async function retrying(fn, tries = 3, delayMs = 700) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
      if (i < tries - 1) await new Promise((r) => setTimeout(r, delayMs * (i + 1)));
    }
  }
  throw lastErr;
}

async function getChallenge() {
  return retrying(async () => {
    const r = await request(BASE + '/_guard/api/v1/challenge', {
      headers: API_HEADERS,
      timeout: 20000,
    });
    if (!r.ok) throw new Error('challenge HTTP ' + r.status);
    const ch = await r.json();
    if (typeof ch.bits !== 'number' || typeof ch.payload !== 'string' || typeof ch.sig !== 'string') {
      throw new Error('challenge: неожиданный формат');
    }
    if (ch.algo !== 'sha256' && ch.algo !== 'argon2id') throw new Error('challenge: algo ' + ch.algo);
    if (ch.bits > MAX_BITS) throw new Error('NG Guard: слишком сложная задача (' + ch.bits + ' бит)');
    return ch;
  });
}

/** PoW: возвращает { nonce, solveTimeMs } */
async function solve(ch) {
  const head = concatBytes(b64urlToBytes(ch.payload), new Uint8Array([58])); // payload + ':'
  const enc = new TextEncoder();
  const p = ch.params || {};
  const t0 = Date.now();
  let nonce = 0;

  const hashOnce = async (n) => {
    const input = concatBytes(head, enc.encode(String(n)));
    if (ch.algo === 'sha256') {
      // как в браузерном решателе: sha256(payload + ':' + nonce)
      return new Uint8Array(await crypto.subtle.digest('SHA-256', input));
    }
    const out = await argon2id({
      password: input,
      salt: new Uint8Array(8), // решатель браузера: salt = 8 нулей
      iterations: p.iterations || 1,
      parallelism: p.parallelism || 1,
      memorySize: p.memorySize || 4096,
      hashLength: p.hashLength || 32,
      outputType: 'binary',
    });
    return out;
  };

  for (;;) {
    const hash = await hashOnce(nonce);
    if (leadBits(hash) >= ch.bits) return { nonce: String(nonce), solveTimeMs: Date.now() - t0 };
    nonce++;
    // WASM-хеши непрерывно занимают главный поток — раз в ~25 итераций
    // отдаём event loop, иначе IPC/таймеры (в частности, остальные
    // источники поиска) ждут окончания решения
    if (nonce % 25 === 0) await new Promise((r) => setTimeout(r, 0));
    if (nonce % 250 === 0 && Date.now() - t0 > SOLVE_BUDGET_MS) {
      throw new Error('NG Guard: не удалось решить за ' + Math.round(SOLVE_BUDGET_MS / 1000) + ' c');
    }
  }
}

async function verify(ch, sol) {
  const body = JSON.stringify({
    algo: ch.algo,
    bits: ch.bits,
    demo: false,
    nonce: sol.nonce,
    params: ch.algo === 'argon2id' ? ch.params : undefined,
    payload: ch.payload,
    sig: ch.sig,
    solveTimeMs: sol.solveTimeMs,
  });
  return retrying(async () => {
    const r = await request(BASE + '/_guard/api/v1/verify', {
      method: 'POST',
      headers: API_HEADERS,
      body,
      timeout: 20000,
    });
    if (r.status === 429) throw new Error('NG Guard: rate limit'); // повтор с паузой
    if (!r.ok) throw new Error('verify HTTP ' + r.status);
    const data = await r.json().catch(() => null);
    if (!data || data.ok !== true) throw new Error('verify: отказ сервера');
    return data;
  }, 3, 1200);
}

let solvedAt = 0;
let inflight = null;

/** решить челлендж (общий in-flight для параллельных запросов) */
function solveGuard() {
  if (inflight) return inflight;
  inflight = (async () => {
    const ch = await getChallenge();
    const sol = await solve(ch);
    await verify(ch, sol);
    solvedAt = Date.now();
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}

/**
 * Запрос к newgrounds.com с автоматическим обходом Guard.
 * При 403 c страницей NG Guard — решает челлендж и повторяет один раз.
 */
async function ngFetch(url, opts = {}) {
  // сеть бывает рвётся (TUN/прокси) — повторяем и обычные запросы
  let r = await retrying(() => request(url, opts), 3, 500);
  if (r.status !== 403) return r;

  const probe = r.clone();
  const txt = await probe.text().catch(() => '');
  if (!txt.includes('NG Guard')) return r; // не наш случай — отдаём как есть

  // уже решали недавно — возможно, лимит/IP сменился: решаем заново
  await solveGuard();
  r = await retrying(() => request(url, opts), 2, 700);
  if (r.status === 403) {
    const t2 = await r.clone().text().catch(() => '');
    if (t2.includes('NG Guard')) throw new Error('HTTP 403 (NG Guard)');
  }
  return r;
}

module.exports = { ngFetch, solveGuard, BASE };
