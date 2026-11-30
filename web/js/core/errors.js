/* Отметки для проверки сайта без окна (src/rating_f1/webcheck.py).
 * Страница ставит data-ready="1", когда начальная настройка закончена, и data-error
 * с первой ошибкой — сломанный скрипт, отказ промиса, console.error или незагрузившийся
 * свой файл. По этим двум атрибутам headless-браузер отличает живую страницу от пустой.
 */
(function (F1) {
  "use strict";

  const root = document.documentElement;
  const LIMIT = 300;  // в атрибут кладём только начало ошибки: он читается глазами в отчёте

  // Первая ошибка важнее следующих: по ней и чинят.
  function record(text) {
    if (!root.hasAttribute("data-error")) root.setAttribute("data-error", String(text || "ошибка").slice(0, LIMIT));
  }

  // Свой адрес — тот же протокол и хост, что у страницы; внешние CDN и картинки не считаем.
  function own(url) {
    try {
      const parsed = new URL(url, location.href);
      return parsed.protocol === location.protocol && parsed.host === location.host;
    } catch (error) {
      return false;
    }
  }

  // Путь от папки страницы: «js/core/data.js:12» вместо «file:///C:/…» — иначе адрес
  // съедает предел в 300 знаков и в отчёте не видно, что именно сломалось.
  function shortUrl(url) {
    const clean = String(url || "").split("#")[0].split("?")[0];
    const base = location.href.split("#")[0].split("?")[0];
    const folder = base.slice(0, base.lastIndexOf("/") + 1);
    return clean.startsWith(folder) ? clean.slice(folder.length) : clean;
  }

  // capture=true — ловим и ошибки загрузки <script>/<link>, у которых нет всплытия.
  window.addEventListener("error", (event) => {
    const target = event.target;
    if (target && target !== window && target.tagName) {
      if (target.tagName === "IMG") return;  // фото пилота может не загрузиться — страница это переживает
      const url = target.src || target.href || "";
      if (url && own(url)) record(`не загрузился ${shortUrl(url)}`);
      return;
    }
    const where = event.filename ? ` (${shortUrl(event.filename)}:${event.lineno})` : "";
    record(`ошибка скрипта: ${event.message || "без описания"}${where}`);
  }, true);

  window.addEventListener("unhandledrejection", (event) => {
    const reason = event.reason;
    record(`необработанный отказ: ${reason && reason.message ? reason.message : String(reason)}`);
  });

  // Свой console.error тоже отмечаем, но исходный вызываем: в консоли браузера остаётся всё.
  const original = console.error.bind(console);
  console.error = function () {
    const parts = Array.from(arguments).map((item) => (item && item.message ? item.message : String(item)));
    record(`console.error: ${parts.join(" ")}`);
    original.apply(null, arguments);
  };

  F1.core = Object.assign(F1.core || {}, {
    ready() { root.setAttribute("data-ready", "1"); },
    fail(text) { record(text); },
  });
})(window.F1 = window.F1 || {});
