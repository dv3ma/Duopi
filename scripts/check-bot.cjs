/* Проверка доступности общего бота: getMe + короткий getUpdates (без вывода токена) */
const { SHARED_BOT } = require('../lib/defaults.js');

async function tg(method, params) {
  const res = await fetch(`https://api.telegram.org/bot${SHARED_BOT.token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(params || {}),
    signal: AbortSignal.timeout(15000),
  });
  return res.json();
}

(async () => {
  const me = await tg('getMe');
  console.log('getMe ok=', me.ok, 'username=', me.result && me.result.username);
  const up = await tg('getUpdates', { offset: -1, limit: 1, timeout: 0 });
  console.log('getUpdates ok=', up.ok, 'error=', up.ok ? '' : `${up.error_code} ${up.description}`);
})().catch((e) => console.log('FAIL', e.message));
