# duopi

Кроссплатформенный музыкальный плеер на Electron: лента рекомендаций, поиск по
YouTube / Spotify / SoundCloud / веб-каталогам, тёмная и светлая темы, акценты,
онбординг и удалённое управление через Telegram-бота.

## Возможности

- **Лента рекомендаций** — несколько секций (чарты Deezer, свежие релизы,
  YouTube, SoundCloud, персональные «Для вас» и «Вы слушали»), каждая секция
  обрабатывается независимо: упавший источник не ломает главную.
- **Поиск** по четырём источникам сразу, с переключением вкладок.
- **Полное воспроизведение** — прямые аудио-потоки YouTube ходят через
  локальный прокси-протокол `duopiaudio://` (см. ниже), поэтому нет
  30-секундного лимита превью. Для треков из каталогов Deezer/Spotify
  приложение само находит полную версию на YouTube.
- **Онбординг** — чёрный фон с размытым макетом приложения и пошаговые
  экраны: язык → тема и акцент → автозапуск → источники → вход через
  Telegram-бота → готово.
- **Тёмная/светлая/системная тема**, 15 акцентных цветов.
- **Telegram-бот**: управление плеером с телефона
  (`/play`, `/pause`, `/next`, `/vol …`), вход по 6-значному коду.
- **Сброс настроек** в Настройках — возвращает заводские значения и
  запускает онбординг заново.
- Иконки — локальные шрифты Google Material Symbols, без CDN.
- Безрамочное окно, горячие клавиши, single-instance lock.

## Технические детали: прокси аудио

googlevideo (CDN YouTube) отвечает `403` на «открытый» диапазон
`Range: bytes=0-`, который шлёт Chromium в элемент `<audio>`, и на запросы
с окном больше ~1 МБ. Поэтому в `main.js` зарегистрирована собственная
схема `duopiaudio://`:

1. `resolveStream()` оборачивает URL потока в `duopiaudio://stream/?u=…`.
2. Обработчик `audioProxy()` делает 1-байтовый пробный запрос, узнаёт точный
   размер файла и отдаёт рендереру поток, разрезая его на закрытые
   диапазоны по ≤ 1 MiB (`net.fetch` в главном процессе).
3. Рендерер получает обычный `206` с корректными `Content-Range` /
   `Content-Length`, элемент `<audio>` играет и перематывается как обычно.

## Структура

```
main.js            главный процесс: окно, IPC, меню, прокси duopiaudio, бот
preload.js         мост window.duopi (contextIsolation)
lib/
  settings.js      settings.json (Store), заводские значения, сброс
  youtube.js       youtubei.js: поиск, потоки (IOS-клиент), home, related
  soundcloud.js    api-v2: поиск, progressive-поток, popular
  spotify.js       офиц. API → фолбэк каталога Deezer + ISRC-ссылка
  web.js           каталог Deezer: поиск, чарты, свежие релизы
  feed.js          сборка ленты (каждая секция в try/catch)
  telegram.js      long-polling бота
src/
  index.html       разметка: онбординг + оболочка приложения
  js/              рендерер: app, player, onboarding, bot, ui, i18n
  styles/          base (токены/темы/акценты), app, onboarding
  fonts/           Inter + Material Symbols (woff2, локально)
assets/            иконка (svg → png → icns)
scripts/make-icons.js  генерация иконок
```

## Запуск

```bash
npm install
npm start                      # обычный запуск
npm start -- --remote-debugging-port=9340   # с CDP-отладкой
```

> На некоторых системах Electron ставится распаковкой бинаря вручную —
> тогда в `node_modules/electron` должен лежать `path.txt` с путём к
> исполняемому файлу.

## Сборка

```bash
npm run build:mac     # dmg + zip
npm run build:win     # nsis + portable
npm run build:linux   # appimage + deb
```

Конфигурация electron-builder — в `package.json` (блок `build`), ресурсы
иконок — в `assets/` (`icon.icns` для macOS, `icon.png` для Windows/Linux).

## Настройки

Хранятся в `settings.json` в каталоге данных приложения
(`~/Library/Application Support/duopi/` на macOS). Кнопка
**«Сбросить настройки»** в Настройках обнуляет файл до заводских значений и
перезапускает приложение с онбордингом.

## Отладка

```bash
# консоль рендера
CDP_PORT=9340 node /tmp/cdp.mjs console

# выполнить JS в рендерере
CDP_PORT=9340 node /tmp/cdp.mjs eval "document.title"

# скриншот
CDP_PORT=9340 node /tmp/cdp.mjs shot /tmp/duopi.png
```

Перед запуском с отладкой убедитесь, что нет других инстансов:
`pkill -f "duopi/node_modules/electron"` и удалите `SingletonLock` /
`SingletonSocket` из каталога данных приложения.

## Лицензия

MIT

## Указывайте пожалуйста этот репозиторий, когда делаете свою версию.

## ТГК разработчика: https://t.me/duopi_music

