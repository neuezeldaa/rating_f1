/* Хранилище вкладки (sessionStorage): выбранные веса и другие настройки переходят между страницами.
 * В приватном режиме и при запрете хранилища браузер бросает исключение — тогда тихо отдаём запас
 * и ничего не сохраняем: страница должна работать и без хранилища. */
(function (F1) {
  "use strict";

  const PREFIX = "f1:";

  function load(key, fallback) {
    try {
      const raw = sessionStorage.getItem(PREFIX + key);
      return raw == null ? fallback : JSON.parse(raw);
    } catch (error) {
      return fallback;
    }
  }

  function save(key, value) {
    try {
      sessionStorage.setItem(PREFIX + key, JSON.stringify(value));
    } catch (error) {
      // Хранилища нет или оно переполнено: настройка просто не переживёт переход.
    }
  }

  F1.core = Object.assign(F1.core || {}, { store: { load, save } });
})(window.F1 = window.F1 || {});
