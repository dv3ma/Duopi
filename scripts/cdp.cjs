/* Одноразовая оценка JS в запущенном Electron через CDP.
   Запуск: node scripts/cdp.cjs "выражение"  (порт 9333) */
const PORT = process.env.CDP_PORT || '9333';

async function target() {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = list.find((t) => t.type === 'page' && !/mini=1/.test(t.url));
  if (!page) throw new Error('page target not found');
  return page.webSocketDebuggerUrl;
}

(async () => {
  // выражение можно передать файлом: node scripts/cdp.cjs --file <путь>
  const expr =
    process.argv[2] === '--file'
      ? require('fs').readFileSync(process.argv[3], 'utf8')
      : process.argv[2];
  if (!expr) throw new Error('no expression');
  const ws = new WebSocket(await target());
  const out = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), 20000);
    ws.addEventListener('open', () => {
      ws.send(
        JSON.stringify({
          id: 1,
          method: 'Runtime.evaluate',
          params: { expression: expr, awaitPromise: true, returnByValue: true },
        })
      );
    });
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id !== 1) return;
      clearTimeout(timer);
      const r = msg.result || {};
      if (r.exceptionDetails) resolve({ error: r.exceptionDetails.exception?.description || r.exceptionDetails.text });
      else resolve({ value: r.result?.value });
      ws.close();
    });
    ws.addEventListener('error', () => reject(new Error('ws error')));
  });
  console.log(JSON.stringify(out));
})().catch((e) => {
  console.log(JSON.stringify({ error: e.message }));
  process.exit(1);
});
