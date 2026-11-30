/* Переадресация старых ссылок одностраничной главной на отдельные страницы.
 * Подключается в <head> index.html до остального: старые адреса вида #2026/max_verstappen,
 * #race/2024/12, #f15, #graph-card и #method открывают нужную страницу с тем же якорем.
 * Адрес без якоря — это уже главная: текущий сезон на index.html, переадресовывать некуда.
 */
(function (F1) {
  "use strict";

  // Раздел по первому куску старого якоря: #race/… — разбор гонки (якорь едет целиком),
  // #races-card, #f15, #graph-card и #method — сами разделы (у них якоря нет).
  const TARGETS = {
    race: "race.html",
    "races-card": "race.html",
    f15: "f15.html",
    "graph-card": "graph.html",
    method: "method.html",
  };
  const RATING = "rating.html";

  // ?lang=en сохраняется: английская версия остаётся английской на новой странице.
  const LANG = /(?:^|[?&])lang=en(?:&|$)/.test(location.search) ? "?lang=en" : "";

  // Старый якорь → адрес новой страницы. Всё, что не названо выше (охват, пилот, сравнение,
  // #ever/…), — это охваты и пилоты рейтинга: они едут на rating.html с тем же якорем.
  function legacyTarget(hash) {
    const raw = String(hash || "").replace(/^#/, "");
    const [first, ...rest] = raw.split("/");
    const page = TARGETS[first] || RATING;
    if (first === "race") return page + LANG + (rest.length ? `#${rest.join("/")}` : "");
    return page + LANG + (page === RATING && raw ? `#${raw}` : "");
  }

  // Без якоря главная (текущий сезон) остаётся на месте; переадресация — только для старых
  // адресов с якорем: #2026/max_verstappen, #race/…, #f15, #graph-card, #method и подобных.
  function redirect() {
    if (location.hash && location.hash !== "#") location.replace(legacyTarget(location.hash));
  }
  redirect();
  // Старая ссылка при уже открытой главной (закладка, правка адреса) не перезагружает страницу —
  // браузер меняет только якорь. Своих якорей у главной нет, поэтому и тогда — на нужную страницу.
  window.addEventListener("hashchange", redirect);

  F1.core = Object.assign(F1.core || {}, { legacyTarget });
})(window.F1 = window.F1 || {});
