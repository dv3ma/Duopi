/**
 * Зимний декор (просьба пользователя):
 *   • spawnSnow() — падающие снежинки поверх всего интерфейса, включая плеер;
 *   • wireFrost() — «замерзание»: если трек стоит на паузе ~минуту, вокруг
 *     рамки окна плавно намерзает лёд; запуск воспроизведения тает мгновенно.
 *
 * Слой снега и рамка льда — pointer-events:none, поэтому ничего не перехватывают.
 */

/** Создать слой снежинок в host (по умолчанию — весь документ). */
export function spawnSnow(host = document.body, n = 26) {
  if (!host || document.getElementById('snow')) return null;
  const layer = document.createElement('div');
  layer.className = 'snow';
  layer.id = 'snow';
  layer.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < n; i++) {
    const f = document.createElement('i');
    const size = 2 + Math.random() * 3.5;
    f.style.left = (Math.random() * 100).toFixed(2) + '%';
    f.style.width = size.toFixed(1) + 'px';
    f.style.height = size.toFixed(1) + 'px';
    f.style.setProperty('--dx', (Math.random() * 90 - 45).toFixed(0) + 'px');
    f.style.setProperty('--o', (0.3 + Math.random() * 0.55).toFixed(2));
    f.style.animationDuration = (9 + Math.random() * 15).toFixed(1) + 's';
    f.style.animationDelay = (-Math.random() * 24).toFixed(1) + 's';
    layer.appendChild(f);
  }
  host.appendChild(layer);
  return layer;
}

/**
 * Лёд на паузе: через delayMs неподвижности трека включаем класс frost-on
 * (CSS сам плавно намерзает ~14 с), при любом воспроизведении — снимаем
 * (лёд тает ~1.6 с). player — модуль src/js/player.js.
 */
export function wireFrost(player, delayMs = 60000) {
  let timer = null;
  const update = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (player.isPlaying()) {
      document.documentElement.classList.remove('frost-on');
      return;
    }
    // есть что замораживать — только с выбранным треком
    if (!player.current()) return;
    timer = setTimeout(() => {
      document.documentElement.classList.add('frost-on');
      timer = null;
    }, delayMs);
  };
  player.on('change', update);
  player.on('tick', () => {
    // воспроизведение пошло (в т.ч. после буферизации) — лёд тает сразу
    if (player.isPlaying() && document.documentElement.classList.contains('frost-on')) {
      document.documentElement.classList.remove('frost-on');
    }
  });
  update();
  return update;
}
