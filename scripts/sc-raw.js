/* Сырой ответ api-v2 поиска SoundCloud: id, duration, policy, транскодинги.
   Запуск: node scripts/sc-raw.js "запрос"  */
const { text, json } = require('../lib/util.js');

async function discoverClientId() {
  const home = await text('https://soundcloud.com/', { headers: { Accept: 'text/html' } });
  const assets = [...new Set(home.match(/https:\/\/a-v2\.sndcdn\.com\/assets\/[0-9]+-[a-z0-9]+\.js/g) || [])].slice(0, 14);
  for (const url of assets) {
    try {
      const src = await text(url, { headers: { Accept: 'text/javascript' } });
      const m = src.match(/client_id[=:"]{1,4}"?([a-zA-Z0-9]{20,40})/);
      if (m) return m[1];
    } catch {}
  }
  throw new Error('client_id not found');
}

const q = process.argv[2] || 'Knife Party';

(async () => {
  const cid = await discoverClientId();
  const url = `https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(q)}&limit=10&linked_partitioning=1&client_id=${cid}`;
  const data = await json(url, { headers: { Accept: 'application/json', Referer: 'https://soundcloud.com/', Origin: 'https://soundcloud.com' }, timeout: 20000 });
  const list = Array.isArray(data.collection) ? data.collection : [];
  for (const t of list) {
    const tr = (t.media && t.media.transcodings) || [];
    console.log(JSON.stringify({
      id: t.id,
      title: String(t.title || '').slice(0, 42),
      dur: Math.round((t.duration || 0) / 1000),
      policy: t.policy,
      monet: t.monetization_model,
      kind: t.kind,
      tr: tr.map((x) => `${x.format.protocol}/${x.format.mime_type.split('/')[1]}${/preview/.test(x.url) ? '(preview-url)' : ''}`),
    }));
  }
})().catch((e) => {
  console.error('ERR', e.message);
  process.exit(1);
});
