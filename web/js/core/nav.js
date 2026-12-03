/* Общая шапка и подвал страниц: один список разделов, меню на узком экране, переключатель языка. */
(function (F1) {
  "use strict";

  const { $, el, EN, L, LOCALE, GP_RU, dateRu, meta, syncLangLink } = F1.core;

  const SEASON = meta.data_through ? meta.data_through.season : (meta.period ? meta.period[1] : "");
  const HOME = "index.html";
  // Разделы сайта: у каждого своя страница; главная — текущий сезон на index.html.
  const SECTIONS = [
    { id: "home", label: () => L(`Сезон ${SEASON}`, `Season ${SEASON}`), href: HOME },
    { id: "rating", label: () => L("Рейтинг", "Rating"), href: "rating.html" },
    { id: "races", label: () => L("Гонки", "Races"), href: "race.html" },
    { id: "f15", label: () => L("F1.5", "F1.5"), href: "f15.html" },
    { id: "graph", label: () => L("Граф напарников", "Teammate graph"), href: "graph.html" },
    { id: "method", label: () => L("Методика", "Method"), href: "method.html" },
  ];
  // Страницы без своей ссылки в шапке: карточка пилота живёт внутри раздела «Рейтинг».
  const INNER = { driver: "driver.html" };

  // ?lang=en сохраняется во всех ссылках шапки: английская версия остаётся английской.
  function withLang(href) {
    if (!EN) return href;
    const [path, hash] = href.split("#");
    return `${path}${path.includes("?") ? "&" : "?"}lang=en${hash ? `#${hash}` : ""}`;
  }

  // Адрес раздела или внутренней страницы: свой #… раздела отбрасывается, берётся переданный.
  // Когда раздел переедет на отдельную страницу, поменяется только строка в SECTIONS.
  function sectionHref(id, hash = "") {
    const section = SECTIONS.find((item) => item.id === id);
    const href = section ? section.href : INNER[id];
    if (!href) return withLang(hash);
    return withLang(href.split("#")[0] + hash);
  }

  function sectionLink(section, page) {
    const link = el("a", null, section.label());
    link.href = withLang(section.href);
    if (section.id === page) link.setAttribute("aria-current", "page");
    return link;
  }

  function renderNav() {
    const top = $("#top");
    if (!top) return;  // старая страница: у неё своя шапка с охватом
    // data-section — раздел, к которому относится внутренняя страница (карточка пилота → «Рейтинг»).
    const { page = "", section = "" } = document.documentElement.dataset;
    const active = section || page;
    const brand = el("div", "brand");
    const home = el("a", "brand-name");
    home.href = withLang(HOME);
    home.append(el("span", null, L("Рейтинг пилотов F1", "F1 Driver Rating")));
    brand.append(home);

    const links = el("nav", "top-links");
    links.setAttribute("aria-label", L("Разделы", "Sections"));
    for (const item of SECTIONS) links.append(sectionLink(item, active));
    const lang = el("a", "lang-switch");
    lang.id = "lang-switch";
    lang.href = "?lang=en";
    lang.hreflang = "en";
    lang.lang = "en";
    links.append(lang);

    // Уже 940px: строка ссылок прячется (css/base.css), показывается меню с названием раздела.
    const menu = el("details", "nav-menu");
    const current = SECTIONS.find((item) => item.id === active);
    menu.append(el("summary", null, current ? current.label() : L("Разделы", "Sections")));
    const menuLinks = el("nav", "nav-menu-links");
    menuLinks.setAttribute("aria-label", L("Разделы", "Sections"));
    for (const item of SECTIONS) menuLinks.append(sectionLink(item, active));
    const menuLang = el("a", "lang-switch");
    menuLinks.append(menuLang);
    menu.append(menuLinks);

    top.replaceChildren(brand, links, menu);
    syncLangLink();  // #lang-switch ведёт на тот же адрес с другим языком
    const mainLang = $("#lang-switch");
    if (mainLang) {
      menuLang.setAttribute("href", mainLang.getAttribute("href") || "?lang=en");
      menuLang.textContent = mainLang.textContent;
      menuLang.lang = mainLang.lang;
      menuLang.hreflang = mainLang.hreflang;
    }
  }

  // Подвал: один и тот же текст на всех страницах.
  function renderFooter() {
    const footer = $("#footer");
    if (!footer || !meta.data_through) return;
    const through = meta.data_through;
    const lastRace = EN ? through.race_name : GP_RU[through.race_name] || through.race_name;
    footer.textContent = L(
      "Неофициальный фан-проект, не связан с Formula 1 и FIA. " +
      `Данные: Jolpica F1 API и F1DB (CC BY 4.0), биографии — Википедия (CC BY-SA 4.0), ` +
      "фото — Викисклад (автор и лицензия — под фото). " +
      `Данные после этапа «${lastRace}» ${through.season} года (${dateRu(through.date)}). ` +
      `Сгенерировано ${new Date(meta.generated_at).toLocaleString(LOCALE)}.`,
      "Unofficial fan project, not affiliated with Formula 1 or the FIA. " +
      "Data: Jolpica F1 API and F1DB (CC BY 4.0), biographies — Wikipedia (CC BY-SA 4.0), " +
      "photos — Wikimedia Commons (author and licence under each photo). " +
      `Data through the ${lastRace} ${through.season} (${dateRu(through.date)}). ` +
      `Generated ${new Date(meta.generated_at).toLocaleString(LOCALE)}.`);
  }

  F1.core = Object.assign(F1.core || {}, { renderNav, renderFooter, sectionHref });
})(window.F1 = window.F1 || {});
