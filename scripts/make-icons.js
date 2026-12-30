#!/usr/bin/env node
/**
 * Генерирует иконки duopi из assets/icon.svg
 *  1) растеризует SVG в PNG 1024 (через системный Quick Look qlmanage)
 *  2) собирает .iconset и делает assets/icon.icns (macOS)
 *  3) кладёт assets/icon.png (универсальная, для Windows/Linux и трея)
 *
 * ⚠ Запуск перезаписывает иконку БЕЗ новогодней шапки Деда Мороза.
 *   После `npm run icons` верните зимний вид:
 *       python scripts/make-winter-assets.py   (шапка + tg-icon + .ico + NSIS)
 *       python scripts/make-icns.py            (icns со шапкой для macOS)
 *       python scripts/make-dmg-bg.py          (фон DMG, если стёрся)
 *
 * Запуск: npm run icons
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const { stripWhite } = require('./strip-white');

const ROOT = path.join(__dirname, '..');
const ASSETS = path.join(ROOT, 'assets');
const SVG = path.join(ASSETS, 'icon.svg');
const TMP = path.join(ROOT, '.icon-tmp');
const RASTER = path.join(TMP, 'raster');

function run(cmd, args) {
  return execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
}

function rasterize(size) {
  fs.rmSync(RASTER, { recursive: true, force: true });
  fs.mkdirSync(RASTER, { recursive: true });
  run('qlmanage', ['-t', '-s', String(size), '-o', RASTER, SVG]);
  const file = fs.readdirSync(RASTER).find((f) => f.endsWith('.png'));
  if (!file) throw new Error('qlmanage не вернул PNG');
  const png = path.join(RASTER, file);
  // qlmanage кладёт SVG на белый фон — убираем белое поле вокруг
  // скруглённой иконки, иначе на рабочем столе/лаунчере видны белые углы
  stripWhite(png);
  return png;
}

function main() {
  if (!fs.existsSync(SVG)) throw new Error('нет ' + SVG);

  console.log('• растеризация 1024px…');
  const big = rasterize(1024);
  fs.copyFileSync(big, path.join(ASSETS, 'icon.png'));
  console.log('  → assets/icon.png');

  if (process.platform === 'darwin') {
    console.log('• сборка .iconset → icon.icns…');
    const sizes = [16, 32, 128, 256, 512];
    const iconset = path.join(TMP, 'duopi.iconset');
    fs.rmSync(iconset, { recursive: true, force: true });
    fs.mkdirSync(iconset, { recursive: true });

    for (const s of sizes) {
      const png = rasterize(s);
      fs.copyFileSync(png, path.join(iconset, `icon_${s}x${s}.png`));
      const png2 = rasterize(s * 2);
      fs.copyFileSync(png2, path.join(iconset, `icon_${s}x${s}@2x.png`));
    }
    const out = path.join(ASSETS, 'icon.icns');
    fs.rmSync(out, { force: true });
    run('iconutil', ['-c', 'icns', iconset, '-o', out]);
    console.log('  → assets/icon.icns');
  }

  fs.rmSync(TMP, { recursive: true, force: true });
  console.log('готово ✓');
}

main();
