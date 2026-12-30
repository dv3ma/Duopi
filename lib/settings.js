'use strict';

const { app } = require('electron');
const fs = require('fs');
const path = require('path');

// Заводские настройки и токен общего бота вынесены в lib/defaults.js
// (без electron) — их же использует локальное ядро мобильного приложения.
const { BOT_TOKEN_ENC, decodeBotToken, SHARED_BOT, DEFAULTS, mergeSettings } = require('./defaults');

class Store {
  constructor() {
    this.file = path.join(app.getPath('userData'), 'settings.json');
    this.data = this.#load();
  }

  #load() {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      const parsed = JSON.parse(raw);
      return this.#merge(structuredClone(DEFAULTS), parsed);
    } catch {
      return structuredClone(DEFAULTS);
    }
  }

  #merge(base, patch) {
    for (const [k, v] of Object.entries(patch || {})) {
      if (v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object' && !Array.isArray(base[k])) {
        base[k] = this.#merge(base[k], v);
      } else {
        base[k] = v;
      }
    }
    return base;
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2), 'utf8');
    } catch (e) {
      console.error('[settings] save failed:', e.message);
    }
  }

  all() {
    return this.data;
  }

  get(key) {
    return this.data[key];
  }

  set(patch) {
    this.data = this.#merge(this.data, patch || {});
    this.save();
    return this.data;
  }

  addHistory(track) {
    if (!track || !track.id) return;
    const list = this.data.history.filter((t) => t.uid !== track.uid);
    list.unshift({ ...track, playedAt: Date.now() });
    this.data.history = list.slice(0, 60);
    this.save();
  }

  toggleFavorite(track) {
    const i = this.data.favorites.findIndex((t) => t.uid === track.uid);
    if (i >= 0) {
      this.data.favorites.splice(i, 1);
      // фиксируем удаление: без метки union-слияние с аккаунтом
      // воскресило бы трек на другом устройстве
      const rem = { ...(this.data.favRemoved || {}) };
      rem[track.uid] = Date.now();
      const keys = Object.keys(rem);
      if (keys.length > 200) {
        for (const k of keys.sort((a, b) => rem[a] - rem[b]).slice(0, keys.length - 200)) delete rem[k];
      }
      this.data.favRemoved = rem;
    } else {
      this.data.favorites.unshift({ ...track, addedAt: Date.now() });
      // пере-добавление после удаления: старая метка больше не актуальна
      if (this.data.favRemoved && this.data.favRemoved[track.uid]) {
        const rem = { ...this.data.favRemoved };
        delete rem[track.uid];
        this.data.favRemoved = rem;
      }
    }
    this.save();
    return i < 0;
  }

  isFavorite(uid) {
    return this.data.favorites.some((t) => t.uid === uid);
  }

  /** Полный сброс к заводским настройкам */
  reset() {
    this.data = structuredClone(DEFAULTS);
    this.save();
    return this.data;
  }
}

module.exports = { Store, DEFAULTS, SHARED_BOT };
