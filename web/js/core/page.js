/* Запуск страницы на общем каркасе: шапка и подвал, догрузка частей данных, init и отметка готовности. */
(function (F1) {
  "use strict";

  const { $, el, L, meta, need, renderNav, renderFooter, ready, fail } = F1.core;

  const noData = () => L("Нет данных: запустите python -m rating_f1.pipeline",
    "No data: run python -m rating_f1.pipeline");

  // Вместо страницы — понятное сообщение в <main>: data-error для проверки сайта ставит fail.
  function message(text) {
    const main = $("main");
    if (main) main.replaceChildren(el("p", "hint load-error", text));
  }

  function start({ needs = [], init } = {}) {
    renderNav();
    renderFooter();
    if (!meta.period) {  // данные не пришли: догружать нечего
      message(noData());
      fail(noData());
      return;
    }
    need(needs, (loaded) => {
      if (!loaded) {
        message(noData());
        fail(noData());
        return;
      }
      try {
        init();
      } catch (error) {
        fail(String((error && error.message) || error));
        return;
      }
      ready();
    });
  }

  F1.core = Object.assign(F1.core || {}, { start });
})(window.F1 = window.F1 || {});
