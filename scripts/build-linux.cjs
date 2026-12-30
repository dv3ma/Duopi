#!/usr/bin/env node
/**
 * Сборка Linux-дистрибутивов с учётом платформы запуска.
 *
 * AppImage нельзя собрать на Windows (electron-builder берёт darwin/mksquashfs),
 * поэтому на Windows собираем tar.gz (+ deb/rpm/pacman идут внутри целей конфига,
 * но тоже требуют внешних утилит — их мы не трогаем), а на macOS/Linux — всё.
 *
 * Запуск:
 *   npm run build:linux            (на Windows: tar.gz; на Linux/macOS: всё)
 *   npm run build:linux:appimage   (только на Linux/macOS)
 */
const { spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const isWin = process.platform === 'win32';
const only = process.argv[2]; // например: AppImage | tar.gz

let targets = only ? [only] : (isWin ? ['tar.gz'] : null); // null = все цели из конфига

const bin = path.join(
  'node_modules',
  '.bin',
  isWin ? 'electron-builder.cmd' : 'electron-builder'
);

const args = ['--linux'];
if (targets) args.push(...targets);

console.log(`[build-linux] platform=${process.platform} targets=${targets ? targets.join(',') : 'all'}`);
const r = spawnSync(bin, args, { stdio: 'inherit', shell: isWin });
process.exit(r.status == null ? 1 : r.status);
