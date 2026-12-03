/* Страница пилота: биография и надёжность, история сезонов, признаки групп, дождь и дуэль сезона. */
(function (F1) {
  "use strict";

  const { $, EN, L, country, dateRu, drivers, el, scopeGroups } = F1.core;
  const { gNodes, reliabilityText } = F1.engine;
  const { bioBlock, conditionsBlock, featureList, historyTable, teammateBlock } = F1.rating;
  const { view, isPeriod, cardHead, seasonHistory } = F1.driver;

  function section(id, title) {
    const card = el("section", "card");
    card.id = id;
    cardHead(card, `${id}-title`, title);
    return card;
  }

  // О пилоте: биография, страна и даты, надёжность сравнения через сеть напарников.
  function aboutCard() {
    const driver = drivers[view.id];
    const card = section("driver-about", L("О пилоте", "About the driver"));
    const bio = EN ? driver.bio_en : driver.bio;
    if (bio) card.append(bioBlock(bio));
    const facts = [country(driver.nationality)];
    if (driver.dob) facts.push(L(`родился ${dateRu(driver.dob)}`, `born ${dateRu(driver.dob)}`));
    if (driver.debut) facts.push(L(`дебют в F1 — ${driver.debut}`, `F1 debut ${driver.debut}`));
    card.append(el("p", "hint", facts.join(" · ")));
    const node = gNodes.get(view.id);
    if (node) {
      card.append(el("p", "hint", L(
        `Надёжность сравнения с остальными пилотами: ${reliabilityText(node)} · ` +
        `напарников ${node.teammates}` + (node.bridge_cut ? ` · «мост»: без него от сети отрываются пилотов — ${node.bridge_cut}` : ""),
        `Reliability of comparison with other drivers: ${reliabilityText(node)} · teammates ${node.teammates}` +
        (node.bridge_cut ? ` · “bridge”: without them ${node.bridge_cut} drivers split off the network` : ""))));
    }
    return card;
  }

  // История сезонов таблицей: место, балл с вилкой, место в чемпионате, победы и подиумы.
  function historyCard() {
    const card = section("driver-history", L("Сезоны", "Seasons"));
    const history = seasonHistory();
    if (!history) {
      card.append(el("p", "empty", L("Догружаем сезоны…", "Loading the seasons…")));
      return card;
    }
    if (!history.length) return null;
    card.append(historyTable(history));
    return card;
  }

  // За весь период счёт аварий и штрафов собирается по всем сезонам — до их загрузки признаков нет.
  function featuresCard(entry) {
    const card = section("driver-features", L("Признаки по группам", "Features by group"));
    card.append(isPeriod() && !view.seasons
      ? el("p", "empty", L("Догружаем сезоны…", "Loading the seasons…"))
      : featureList(scopeGroups(view.scope), entry));
    return card;
  }

  // Дождь и типы трасс, а в сезоне — ещё и расшифровка «Против напарника».
  function conditionsCard(entry) {
    const card = section("driver-conditions", L("Дождь, трассы и напарник", "Rain, tracks and the teammate"));
    const block = conditionsBlock(view.id, entry);
    if (block) card.append(block);
    const history = seasonHistory();
    const season = isPeriod()
      ? (history && history.length ? history[history.length - 1] : null)
      : { season: Number(view.scope), e: entry };
    if (season && season.e.tm) card.append(teammateBlock(season));
    return card.childElementCount > 1 ? card : null;
  }

  function renderMore(entry) {
    const box = $("#driver-more");
    box.replaceChildren();
    const left = el("div", "driver-col");
    const right = el("div", "driver-col");
    for (const card of [historyCard(), conditionsCard(entry), aboutCard()]) if (card) left.append(card);
    right.append(featuresCard(entry));
    box.append(left, right);
  }

  F1.driver = Object.assign(F1.driver || {}, { renderMore });
})(window.F1 = window.F1 || {});
