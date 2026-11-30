/* Страница «Методика»: четыре карточки шагов и полный текст сразу, на общем каркасе сайта. */
(function (F1) {
  "use strict";

  const { start } = F1.core;
  const { renderMethod, renderMethodCards } = F1.method;

  start({
    init() {
      renderMethodCards();
      renderMethod();
    },
  });
})(window.F1 = window.F1 || {});
