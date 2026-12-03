/* Главная: карточки-ссылки на все разделы сайта. */
(function (F1) {
  "use strict";

  const { $, L, el, sectionHref } = F1.core;

  // Раздел, якорь на его странице и одна строка пояснения.
  const SECTIONS = [
    { id: "rating", hash: "#all", title: () => L("Все сезоны и «Все времена»", "All seasons and all time"),
      note: () => L("Рейтинг каждого сезона с 1996 года и «Все времена» с 1950-го.",
        "Every season since 1996 and the all-time list since 1950.") },
    { id: "races", hash: "", title: () => L("Гонки", "Races"),
      note: () => L("Гонки сезона и разбор каждой: ход, итоги, влияние.",
        "Season rounds and a full analysis of every race: progress, results, impact.") },
    { id: "f15", hash: "", title: () => L("F1.5", "F1.5"),
      note: () => L("Чемпионат без топ-команд: кто был лучшим из остальных.",
        "The championship without the top teams: the best of the rest.") },
    { id: "graph", hash: "", title: () => L("Граф напарников", "Teammate graph"),
      note: () => L("Кто с кем ездил в одной команде и насколько сильны напарники.",
        "Who shared a team with whom and how strong the teammates were.") },
    { id: "method", hash: "", title: () => L("Методика", "Method"),
      note: () => L("Как считается рейтинг, чем он проверен и где его границы.",
        "How the rating is calculated, how it is checked and where its limits are.") },
  ];

  // Карточки-ссылки: номер, заголовок раздела и строка пояснения.
  function renderSections() {
    const box = $("#home-sections");
    if (!box) return;
    box.replaceChildren();
    SECTIONS.forEach((section, i) => {
      const card = el("a", "home-section");
      card.href = sectionHref(section.id, section.hash);
      card.append(el("span", "home-section-num", String(i + 1).padStart(2, "0")),
        el("span", "home-section-title", section.title()),
        el("span", "home-section-note", section.note()));
      box.append(card);
    });
  }

  F1.home = Object.assign(F1.home || {}, { renderSections });
})(window.F1 = window.F1 || {});
