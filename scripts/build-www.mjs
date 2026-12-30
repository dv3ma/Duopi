/* Сборка веб-интерфейса в www/ для мобильного приложения (Capacitor).
   src/ копируется как есть, assets/ ложится внутрь www/assets,
   ссылки вида ../assets/ переписываются в ./assets/.
   Дополнительно собирается локальное ядро (core/entry.js → www/js/core.js)
   и вставляется <script core.js> перед bridge.js в www/index.html —
   src/index.html не трогаем, его грузит Electron (там API из preload).
   Запуск: node scripts/build-www.mjs */
import { cpSync, mkdirSync, readFileSync, writeFileSync, readdirSync, statSync, rmSync } from 'node:fs';
import { join, dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'src');
const www = join(root, 'www');

rmSync(www, { recursive: true, force: true });
mkdirSync(www, { recursive: true });

// 1. интерфейс целиком
cpSync(src, www, { recursive: true });

// 2. иконка/ассеты внутрь www
mkdirSync(join(www, 'assets'), { recursive: true });
cpSync(join(root, 'assets'), join(www, 'assets'), { recursive: true });

// 3. переписать ../assets/ → ./assets/ (иначе за пределами www не найдётся)
let fixed = 0;
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      walk(p);
      continue;
    }
    if (!/\.(html|js|mjs|css|json)$/.test(name)) continue;
    const text = readFileSync(p, 'utf8');
    if (text.includes('../assets/')) {
      writeFileSync(p, text.replaceAll('../assets/', './assets/'));
      fixed += 1;
    }
  }
}
walk(www);

// 4. локальное ядро приложения: core/entry.js + lib/* → www/js/core.js
const t0 = Date.now();
await build({
  entryPoints: [join(root, 'core', 'entry.js')],
  bundle: true,
  outfile: join(www, 'js', 'core.js'),
  format: 'iife',
  platform: 'browser',
  target: ['chrome107'],
  charset: 'utf8',
  define: {
    'process.env.DUOPI_DEBUG': 'false',
    'process.env.NODE_ENV': '"production"',
    global: 'globalThis',
  },
  alias: {
    'node:http': join(root, 'core/shims/node-http.js'),
    'node:https': join(root, 'core/shims/node-https.js'),
    http: join(root, 'core/shims/node-http.js'),
    https: join(root, 'core/shims/node-https.js'),
  },
  plugins: [
    {
      // lib/bigfetch.js живёт на node:http/https — в браузере заменяем
      // на обычный fetch (на Android его перехватывает CapacitorHttp)
      name: 'duopi-bigfetch-shim',
      setup(build) {
        build.onResolve({ filter: /bigfetch\.js$/ }, () => ({ path: join(root, 'core/shims/bigfetch.js') }));
      },
    },
  ],
  logLevel: 'info',
});

// 5. вставить core.js перед bridge.js (порядок: ядро → мост → интерфейс)
const htmlPath = join(www, 'index.html');
let html = readFileSync(htmlPath, 'utf8');
if (!html.includes('./js/core.js')) {
  html = html.replace(
    '<script src="./js/bridge.js"></script>',
    '<script src="./js/core.js"></script>\n    <script src="./js/bridge.js"></script>'
  );
  writeFileSync(htmlPath, html);
}

const size = statSync(join(www, 'js', 'core.js')).size;
console.log(
  `[www] собрано: ${relative(root, www)} (переписано файлов: ${fixed}, core.js: ${(size / 1048576).toFixed(1)} МБ за ${((Date.now() - t0) / 1000).toFixed(1)} с)`
);
