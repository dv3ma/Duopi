/* Разведка: что SoundCloud отдаёт за «30-секундные» треки из поиска.
   Запуск: node scripts/sc-probe.js "запрос"  */
const sc = require('../lib/soundcloud.js');
const { request } = require('../lib/util.js');

const q = process.argv[2] || 'Bonfire Knife Party';

(async () => {
  // достаём «сырой» ответ поиска, чтобы увидеть duration/policy/media
  const cid = await (async () => {
    // discoverClientId не экспортируется — достаём через stream-путь: берём из поиска
    return null;
  })();
  const list = await sc.search(q, 8);
  for (const t of list) {
    console.log(JSON.stringify({ id: t.id, title: t.title.slice(0, 50), dur: t.duration, uid: t.uid }));
  }
  // у самого подозрительного (duration ~30) смотрим транскодинги через stream()
  const short = list.find((t) => t.duration && t.duration <= 35);
  const full = list.find((t) => t.duration && t.duration > 60);
  for (const t of [short, full].filter(Boolean)) {
    const s = await sc.stream(t.scUrl).catch((e) => ({ err: e.message }));
    console.log('STREAM', t.duration, t.title.slice(0, 40), '->', JSON.stringify(s).slice(0, 200));
  }
})().catch((e) => {
  console.error('ERR', e.message);
  process.exit(1);
});
