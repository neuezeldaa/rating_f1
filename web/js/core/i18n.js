/* Язык страницы: русский или английский (?lang=en), перевод надписей и переключатель языка. */
(function (F1) {
  "use strict";

  const { $ } = F1.core;

  // ---------- язык: ?lang=en — английская версия, иначе русская ----------
  const EN = new URLSearchParams(location.search).get("lang") === "en";
  const L = (ru, en) => (EN ? en : ru);  // текст по-русски или по-английски
  const LOCALE = EN ? "en-GB" : "ru-RU";
  // русские названия групп длиннее английских — столбцу подписей в карточке нужно больше места
  if (!EN) document.documentElement.style.setProperty("--label-w", "152px");
  if (EN) {
    document.documentElement.lang = "en";
    document.title = "F1 driver rating";
    for (const node of document.querySelectorAll("[data-en]")) node.textContent = node.dataset.en;
    for (const node of document.querySelectorAll("[data-en-aria]")) node.setAttribute("aria-label", node.dataset.enAria);
    for (const node of document.querySelectorAll("[data-en-title]")) node.title = node.dataset.enTitle;
  }
  // Переключатель языка ведёт на тот же охват, пилота и сравнение (они в #адресе).
  function syncLangLink() {
    const link = $("#lang-switch");
    if (!link) return;
    const params = new URLSearchParams(location.search);
    if (EN) params.delete("lang");
    else params.set("lang", "en");
    const query = params.toString();
    link.href = `${location.pathname}${query ? `?${query}` : ""}${location.hash}`;
    link.textContent = EN ? "Русский" : "English";
    link.lang = EN ? "ru" : "en";
    link.hreflang = EN ? "ru" : "en";
  }
  syncLangLink();

  F1.core = Object.assign(F1.core || {}, { EN, L, LOCALE, syncLangLink });
})(window.F1 = window.F1 || {});
