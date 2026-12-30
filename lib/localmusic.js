'use strict';

/**
 * «Музыка с устройства» — общая часть для десктопа (fs) и телефона
 * (Capacitor Filesystem): распознавание аудиофайлов и сборка трека.
 *
 * Имя файла по схеме «Исполнитель - Название.mp3» разбирается на
 * исполнителя и название; остальное берётся как есть.
 */

const AUDIO_EXT = /\.(mp3|m4a|aac|flac|ogg|opus|wav|webm|amr|wma)$/i;

/** «Исполнитель - Название» → { artist, title } */
function parseName(name) {
  const base = String(name || '')
    .replace(/\.[^.]+$/, '')
    .replace(/_/g, ' ')
    .trim();
  const parts = base.split(/\s+[-–—]\s+/);
  if (parts.length >= 2 && parts[0].trim()) {
    return { artist: parts[0].trim(), title: parts.slice(1).join(' - ').trim() || base };
  }
  return { artist: '', title: base };
}

/** Текстовый путь к файлу внутри папки «Музыка» + готовый URL → трек */
function makeTrack(rel, url) {
  const name = String(rel || '').split('/').pop() || '';
  const { artist, title } = parseName(name);
  return {
    uid: 'local:' + rel,
    id: rel,
    title: title || name,
    artist,
    album: '',
    art: '',
    duration: 0,
    source: 'local',
    path: rel,
    localUrl: url || '',
  };
}

module.exports = { AUDIO_EXT, parseName, makeTrack };
