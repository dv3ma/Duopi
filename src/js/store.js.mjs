/**
 * Общий рантайм-стор настроек: чтобы модули без циклических импортов
 * (плеер, офлайн-кэш) видели актуальные настройки.
 * Источник истины — app.settings; сюда значение пушится при загрузке/сохранении.
 */
export const store = {
  settings: {},
};

export function setSettings(s) {
  if (s) store.settings = s;
  return store.settings;
}

export function setting(key, fallback) {
  const v = store.settings?.[key];
  return v === undefined || v === null ? fallback : v;
}
