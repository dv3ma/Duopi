/* Скриншот страницы Electron через CDP (порт 9333).
   Запуск: node scripts/cdp-shot.cjs <выходной.png> [js-выражение перед снимком] */
const PORT = process.env.CDP_PORT || '9333';
const fs = require('fs');

async function target() {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = list.find((t) => t.type === 'page' && !/mini=1/.test(t.url));
  if (!page) throw new Error('page target not found');
  return page.webSocketDebuggerUrl;
}

const out = process.argv[2] || 'shot.png';
const before = process.argv[3] || '';

(async () => {
  const ws = new WebSocket(await target());
  let id = 0;
  const pending = new Map();
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const mid = ++id;
      pending.set(mid, { resolve, reject });
      ws.send(JSON.stringify({ id: mid, method, params }));
    });

  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (!msg.id || !pending.has(msg.id)) return;
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(msg.error.message));
    else resolve(msg.result);
  });

  await new Promise((r) => ws.addEventListener('open', r));
  await send('Page.enable');

  if (before) {
    const r = await send('Runtime.evaluate', { expression: before, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) console.error('before-error:', r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    else console.log('before:', JSON.stringify(r.result?.value));
  }
  await new Promise((r) => setTimeout(r, 700));

  const shot = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
  console.log('saved', out);
  ws.close();
})().catch((e) => {
  console.error(JSON.stringify({ error: e.message }));
  process.exit(1);
});
