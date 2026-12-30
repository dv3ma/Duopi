/* Подключение Telegram-бота (общая логика для онбординга и настроек) */

let waiters = [];

export async function startBot(token) {
  const info = await window.duopi.tg.start(token);
  return info;
}

export async function botStatus() {
  return window.duopi.tg.status();
}

export async function disconnectBot() {
  return window.duopi.tg.stop();
}

/** подписка на событие «логин подтверждён» */
export function onLogin(cb) {
  waiters.push(cb);
  return () => {
    waiters = waiters.filter((f) => f !== cb);
  };
}

export function notifyLogin(payload) {
  waiters.forEach((f) => {
    try {
      f(payload);
    } catch {}
  });
}
