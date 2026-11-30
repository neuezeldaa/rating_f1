/* Главная index.html: вход страницы — сезон в заголовке, рейтинг сезона, последний
 * Гран-при, шесть последних гонок и карточки разделов. Грузится только общая часть
 * данных (data/core.js) и часть текущего сезона; ECharts, граф, F1.5 и методика —
 * на своих страницах. */
(function (F1) {
  "use strict";

  const { $, L, start } = F1.core;
  const { SEASON, renderHeading, renderBoard, renderLastRaces, renderSections, toggleAll } = F1.home;

  // Заголовок вкладки — сразу, не дожидаясь части сезона.
  document.title = L(`Рейтинг пилотов F1 — сезон ${SEASON}`, `F1 Driver Rating — season ${SEASON}`);

  start({
    needs: [`season/${SEASON}`],
    init() {
      renderHeading();
      renderBoard();
      renderLastRaces();
      renderSections();
      const more = $("#home-show-all");
      if (more) more.addEventListener("click", toggleAll);
    },
  });
})(window.F1 = window.F1 || {});
