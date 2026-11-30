/* Главная: сезон из данных и общее состояние выбора пилота для таблицы и карточки. */
(function (F1) {
  "use strict";

  const { meta } = F1.core;

  // Текущий сезон — по данным: последний в охватах; без данных — последний год периода.
  const SEASON = String((meta.data_through && meta.data_through.season)
    || (meta.period && meta.period[1]) || "");

  // driver — выбранный пилот (сначала лидер), showAll — раскрыта ли таблица целиком.
  const state = { driver: null, showAll: false };

  F1.home = Object.assign(F1.home || {}, { SEASON, state });
})(window.F1 = window.F1 || {});
