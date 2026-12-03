/* Общее рейтинга и страницы пилота: короткие подписи групп, реестр графиков, подписи пары и дуэли. */
(function (F1) {
  "use strict";

  const { EN, GROUP_EN, name } = F1.core;
  const { surname } = F1.engine;

  // Короткие подписи: три буквы — в шапке цветной полосы, подлиннее — на осях профиля.
  const ABBR = EN
    ? { results: "Res", above_car: "Car", quali: "Qua", pace: "Pac", racecraft: "Rcr", clean: "Cln", teammate: "Tm",
      dotd: "DotD", career: "Crr" }
    : { results: "Рез", above_car: "Маш", quali: "Ква", pace: "Тмп", racecraft: "Брб", clean: "Акк", teammate: "Нап",
      dotd: "ГД", career: "Кар" };
  const SHORT = EN ? {
    results: "Results", above_car: "Above car", quali: "Quali", pace: "Pace", racecraft: "Racecraft",
    clean: "Clean", teammate: "Teammate", dotd: "Fan vote", career: "Career",
  } : {
    results: "Результ.", above_car: "Над маш.", quali: "Квала", pace: "Темп", racecraft: "Борьба",
    clean: "Аккур.", teammate: "Напарник", dotd: "Гонщ. дня", career: "Карьера",
  };
  const groupName = (g) => (EN && GROUP_EN[g.id] ? GROUP_EN[g.id][0] : g.name);

  // Графики ECharts открытой карточки: освобождаем при смене пилота или охвата.
  const charts = [];
  function disposeCharts() {
    charts.forEach((c) => c.dispose());
    charts.length = 0;
  }

  // Подписи пары для легенд: фамилии, а если они совпадают (Шумахеры, Ферстаппены) — полные имена.
  function pairLabels(a, b) {
    const [sa, sb] = [surname(a), surname(b)];
    return sa === sb ? [name(a), name(b)] : [sa, sb];
  }

  F1.rating = Object.assign(F1.rating || {}, { ABBR, SHORT, groupName, charts, disposeCharts, pairLabels });
})(window.F1 = window.F1 || {});
