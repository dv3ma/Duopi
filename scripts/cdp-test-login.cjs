/* Проверка онбординга через CDP: кнопка «Пропустить» на шаге Telegram
   и работа входа через бота в тестовом инстансе (DUOPI_TEST=1).
   Запуск: node scripts/cdp-test-login.cjs */
const PORT = 9333;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  let list = [];
  for (let i = 0; i < 40; i++) {
    try {
      list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      if (list.some((t) => t.type === 'page')) break;
    } catch {}
    await sleep(1000);
  }
  const page =
    list.find((t) => t.type === 'page' && /index\.html/.test(t.url)) ||
    list.find((t) => t.type === 'page');
  if (!page) {
    console.log('NO PAGE:', JSON.stringify(list.map((t) => `${t.type} ${t.url}`)));
    return;
  }

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = () => rej(new Error('ws error'));
  });
  let id = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m);
      pending.delete(m.id);
    }
  };
  const send = (method, params) =>
    new Promise((res) => {
      const i = ++id;
      pending.set(i, res);
      ws.send(JSON.stringify({ id: i, method, params }));
    });
  const js = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    const d = r.result?.exceptionDetails;
    if (d) return { error: d.exception?.description || d.text };
    return { value: r.result?.result?.value };
  };

  // ждём онбординг
  let ready = false;
  for (let i = 0; i < 30; i++) {
    const r = await js(`!document.getElementById('onboarding')?.hidden`);
    if (r.value) { ready = true; break; }
    await sleep(500);
  }
  console.log('onboarding visible:', ready);
  if (!ready) return;

  const step = async () => (await js(`document.querySelector('#ob-card .ob-title')?.textContent || document.querySelector('#ob-card .ob-tagline')?.textContent || '?'`)).value;
  const click = async (sel) => (await js(`(()=>{const b=document.querySelector('${sel}'); if(!b) return 'missing'; if(b.disabled) return 'disabled'; b.click(); return 'ok';})()`)).value;

  for (let i = 0; i < 5; i++) {
    console.log('step', i, '→', await step(), '| next:', await click('#ob-next'));
    await sleep(750);
  }
  console.log('final step:', await step());
  console.log('skip button:', JSON.stringify((await js(`document.querySelector('#ob-skip')?.textContent || null`)).value));
  console.log('back button:', JSON.stringify((await js(`document.querySelector('#ob-back')?.textContent || null`)).value));
  console.log('next disabled:', (await js(`document.querySelector('#ob-next')?.disabled`)).value);

  // вход через бота: жмём «Войти через Telegram»
  console.log('connect:', await click('#ob-connect'));
  await sleep(6000);
  console.log('live:', JSON.stringify((await js(`document.querySelector('#ob-tg-live')?.textContent || ''`)).value));
  console.log('next disabled after login attempt:', (await js(`document.querySelector('#ob-next')?.disabled`)).value);
  ws.close();
}

main().catch((e) => {
  console.log('FAIL', e.message);
  process.exit(1);
});
