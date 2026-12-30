'use strict';

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

async function request(url, opts = {}) {
  const { headers = {}, timeout = 20000, method = 'GET', body, signal } = opts;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  // внешний сигнал (stop бота) обрывает запрос сразу, не дожидаясь таймаута
  const onAbort = () => ctrl.abort();
  if (signal) {
    if (signal.aborted) ctrl.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    return await fetch(url, {
      method,
      headers: { 'User-Agent': UA, ...headers },
      body,
      redirect: 'follow',
      signal: ctrl.signal,
    });
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

async function text(url, opts) {
  const r = await request(url, opts);
  if (!r.ok) throw httpError(r);
  return r.text();
}

async function json(url, opts) {
  const r = await request(url, opts);
  if (!r.ok) throw httpError(r);
  return r.json();
}

function httpError(res) {
  const e = new Error('HTTP ' + res.status);
  e.status = res.status;
  return e;
}

/** "4:02" / "1:02:03" → секунды */
function secsFromText(s) {
  if (!s) return 0;
  const parts = String(s).split(':').map((p) => parseInt(p, 10));
  if (parts.some(Number.isNaN)) return 0;
  return parts.reduce((acc, p) => acc * 60 + p, 0);
}

function unescapeHtml(s) {
  if (!s) return '';
  return String(s)
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&nbsp;/g, ' ');
}

/** Приводит любое «текстовое» значение youtubei.js / JSON к строке */
function str(v) {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (typeof v.text === 'string') return v.text;
  if (Array.isArray(v.runs)) return v.runs.map((r) => r.text).join('');
  return String(v);
}

/** Подставляет нужный размер обложки (iTunes / SoundCloud / Deezer) */
function resizeArt(url, size = 600) {
  if (!url) return null;
  let u = String(url);
  if (u.includes('mzstatic.com')) {
    u = u.replace(/\/\d+x\d+bb\./, `/${size}x${size}bb.`).replace(/\/\d+x\d+-\w+/, `/${size}x${size}`);
  }
  if (u.includes('sndcdn.com')) u = u.replace(/-large\./, '-t500x500.').replace(/-crop\./, '-t500x500.');
  if (u.includes('dzcdn.net')) u = u.replace(/\/\d+x\d+/, `/${size}x${size}`).replace(/covers\/\d+-/, `covers/${size}-`);
  if (u.startsWith('http://')) u = 'https://' + u.slice(7);
  return u;
}

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

module.exports = { UA, request, text, json, secsFromText, unescapeHtml, str, resizeArt, clamp };
