/* Дуэли пилота с напарниками: за весь период — каждый напарник, в сезоне — счёт сезона. */
(function (F1) {
  "use strict";

  const { L, duelBar, el, monoHead, name } = F1.core;
  const { gAdj, linkText, oriented } = F1.engine;

  const H2H_TOP = 6;

  // Строка дуэли: подпись, полоса с долей побед и значение справа.
  function duelRow(label, won, lost, value, title) {
    const line = el("div", "h2h-row");
    if (title) line.title = title;
    line.append(el("span", "hname", label), duelBar(won, won + lost), el("span", "hval", value));
    return line;
  }

  // Дуэли с каждым напарником за весь период (сеть напарников): [{ id, won, lost, race, title }].
  function periodDuels(id) {
    const mates = (gAdj.get(id) || []).slice().sort((x, y) => y.edge.races - x.edge.races);
    const out = [];
    for (const { to, edge } of mates) {
      const o = oriented(edge, id);
      const race = Boolean(o.race && o.race[0] + o.race[1] > 0);
      const pair = race ? o.race : o.quali;
      if (!pair || pair[0] + pair[1] === 0) continue;
      out.push({ id: to, won: pair[0], lost: pair[1], race, title: linkText(edge, id, to) });
    }
    return out;
  }

  function periodBlock(id) {
    const lines = periodDuels(id).map(({ id: mate, won, lost, race, title }) => {
      const pct = Math.round((100 * won) / (won + lost));
      return duelRow(name(mate), won, lost, `${pct}%${race ? "" : L(" кв.", " q.")}`, title);
    });
    if (!lines.length) return null;
    const block = el("div", "block ruled");
    block.append(monoHead(L("Дуэли с напарниками", "Head-to-head with teammates"), L("впереди на финише", "finished ahead")));
    lines.slice(0, H2H_TOP).forEach((line) => block.append(line));
    if (lines.length > H2H_TOP) {
      const rest = el("div", "block");
      rest.hidden = true;
      lines.slice(H2H_TOP).forEach((line) => rest.append(line));
      const toggle = el("button", "link-btn", L(`Ещё напарников: ${lines.length - H2H_TOP}`, `${lines.length - H2H_TOP} more teammates`));
      toggle.type = "button";
      toggle.addEventListener("click", () => { rest.hidden = false; toggle.remove(); });
      block.append(rest, toggle);
    }
    return block;
  }

  function seasonBlock(current) {
    const tm = current.tm;
    if (!tm || (!tm.h2h_quali && !tm.h2h_race)) return null;
    const block = el("div", "block ruled");
    const mates = (current.teammates || []).map(name).join(", ");
    block.append(monoHead(L("Дуэль с напарником", "Head-to-head with the teammate"), mates));
    for (const [pair, label] of [[tm.h2h_quali, L("Квалификации", "Qualifying")], [tm.h2h_race, L("Гонки", "Races")]]) {
      if (!pair) continue;
      const [won, total] = pair;
      block.append(duelRow(label, won, total - won, `${won}–${total - won}`));
    }
    return block;
  }

  // Блок карточки: в сводке за период — напарники, в сезоне — счёт с напарником.
  function h2hBlock(id, current, isPeriod) {
    return isPeriod ? periodBlock(id) : seasonBlock(current);
  }

  F1.rating = Object.assign(F1.rating || {}, { duelRow, periodDuels, h2hBlock });
})(window.F1 = window.F1 || {});
