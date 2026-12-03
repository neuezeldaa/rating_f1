/* Карточка пилота в правой колонке рейтинга: плитка, место и балл, факты, группы, дуэли и сравнение.
 * Полная карточка — траектория, биография, признаки и история сезонов — на driver.html. */
(function (F1) {
  "use strict";

  const {
    $, EN, EVER, EVER_KEY, L, PERIOD, country, driverTile, drivers, el, everState, groupBars, int, meta, monoHead,
    num, ord, plural, scopeGroups, sectionHref, statStrip, summaryText,
  } = F1.core;
  const { computeScope, state } = F1.engine;
  const { compareBlock, groupName, h2hBlock, shareButton, writeHash } = F1.rating;
  const everCountry = (...args) => F1.rating.everCountry(...args);
  const render = (...args) => F1.rating.render(...args);

  // Шапка карточки: плитка, имя, команды и строка фактов; подпись об авторстве фото — под ней.
  function headBlock(id, who, team, photo, lines) {
    const head = el("div", "card-driver");
    const { tile, credit } = driverTile(id, who, team, photo);
    const text = el("div", "card-driver-text");
    text.append(el("h2", null, who));
    lines.filter(Boolean).forEach((line, i) => text.append(el("span", i ? "card-driver-meta" : "card-driver-team", line)));
    head.append(tile, text);
    return credit ? [head, credit] : [head];
  }

  // Три факта карьеры или сезона: [значение, подпись].
  function recordStrip(items) {
    const strip = el("div", "record-strip");
    for (const [value, label] of items) {
      const cell = el("div", "record-cell");
      cell.append(el("span", "record-val", String(value)), el("span", "record-label", label));
      strip.append(cell);
    }
    return strip;
  }

  const placeWord = (n, one, few, many, en) => `${plural(n, one, few, many, en)}`;

  function linksRow(id) {
    const row = el("div", "card-links");
    const full = el("a", "link-btn", L("Полная карточка →", "Full card →"));
    full.href = sectionHref("driver", `#${state.scope === PERIOD ? PERIOD : state.scope}/${id}`);
    row.append(full, shareButton(writeHash));
    return row;
  }

  function renderDriver() {
    const box = $("#driver");
    box.replaceChildren();
    if (state.scope === EVER_KEY) {
      renderEverDriver(box);
      return;
    }
    const id = state.driver;
    const driver = drivers[id];
    const scope = computeScope(state.scope);
    const current = scope.byId.get(id);
    if (!driver) {
      box.append(el("p", "empty", L("Выберите пилота в таблице.", "Pick a driver in the table.")));
      return;
    }
    if (!current) {
      box.append(el("h2", null, driver.name),
        el("p", "empty", L(`В сезоне ${state.scope} пилот не выступал. Выберите «Все сезоны», ` +
          "чтобы открыть его полную карточку.", `The driver did not race in ${state.scope}. Choose “All seasons” ` +
          "to open the full card.")));
      return;
    }
    const isPeriod = state.scope === PERIOD;
    const other = state.compare ? scope.byId.get(state.compare) || null : null;
    const groups = scopeGroups(state.scope);
    const zero = new Set(groups.filter((g) => !((scope.w[g.id] || 0) > 0)).map((g) => g.id));

    const seasons = isPeriod ? current.seasons || [] : [];
    const years = isPeriod
      ? (seasons.length ? (seasons[0] === seasons[seasons.length - 1] ? `${seasons[0]}` : `${seasons[0]}–${seasons[seasons.length - 1]}`) : "")
      : L(`сезон ${state.scope}`, `${state.scope} season`);
    const races = `${current.starts} ${plural(current.starts, "гонка", "гонки", "гонок", "race")}`;
    const wins = Math.round(current.stats.wins);
    const podiums = Math.round(current.stats.podiums);
    const titles = current.titles || [];
    const note = isPeriod ? (titles.length ? titles.join(", ") : "")
      : current.standing ? (current.champion ? L("чемпион", "champion")
        : L(`${current.standing}-й в чемпионате`, `${ord(current.standing)} in the championship`)) : "";
    box.append(...headBlock(id, driver.name, current.team, driver.photo, [
      (current.teams || []).join(", "),
      [races, years].filter(Boolean).join(" · "),
      [country(driver.nationality), note].filter(Boolean).join(" · "),
    ]));

    box.append(statStrip([
      [L("Место", "Rank"), current.rankNow ? String(current.rankNow) : "—"],
      [L("Балл", "Score"), int(current.score)],
      [L("Вилка", "Likely range"), current.band ? `${int(current.band[0])}–${int(current.band[1])}` : "—", true],
    ]));
    const duel = !isPeriod && current.tm && current.tm.h2h_race
      ? `${current.tm.h2h_race[0]}–${current.tm.h2h_race[1] - current.tm.h2h_race[0]}` : null;
    box.append(recordStrip(isPeriod
      ? [[titles.length, placeWord(titles.length, "титул", "титула", "титулов", "title")],
        [wins, placeWord(wins, "победа", "победы", "побед", "win")],
        [podiums, placeWord(podiums, "подиум", "подиума", "подиумов", "podium")]]
      : [[wins, placeWord(wins, "победа", "победы", "побед", "win")],
        [podiums, placeWord(podiums, "подиум", "подиума", "подиумов", "podium")],
        [duel || "—", L("с напарником", "vs teammate")]]));
    box.append(el("p", "summary", summaryText(groups, current.s, current.score, zero)));
    box.append(groupBars(groups, current.s, zero));
    const h2h = h2hBlock(id, current, isPeriod);
    if (h2h) box.append(h2h);
    box.append(linksRow(id));
    box.append(compareBlock(id, current, other));
  }

  // Карточка пилота из рейтинга всех времён: те же блоки, группы и факты модели всех времён.
  function renderEverDriver(box) {
    const d = EVER.drivers.find((x) => x.id === everState.open);
    if (!d) {
      box.append(el("p", "empty", L("Выберите пилота в таблице.", "Pick a driver in the table.")));
      return;
    }
    const groups = EVER.groups.map((g) => ({ id: g.id, name: groupName(g), about: "" }));
    const linked = d.card && drivers[d.card] ? drivers[d.card] : null;
    const land = EN ? everCountry(d.country_id) : d.country;
    const span = d.years[0] === d.years[1] ? `${d.years[0]}` : `${d.years[0]}–${d.years[1]}`;
    box.append(...headBlock(d.id, d.name, d.team, linked ? linked.photo : null, [
      [land, span].filter(Boolean).join(" · "),
      `${d.starts} ${plural(d.starts, "гонка", "гонки", "гонок", "race")} · ` +
        `${d.poles} ${plural(d.poles, "поул", "поула", "поулов", "pole")}`,
      d.titles.length ? d.titles.join(", ") : "",
    ]));
    box.append(statStrip([
      [L("Место", "Rank"), String(d.rank)],
      [L("Балл", "Score"), int(d.rating)],
      [L("Титулы", "Titles"), String(d.titles.length)],
    ]));
    box.append(recordStrip([
      [d.wins, placeWord(d.wins, "победа", "победы", "побед", "win")],
      [d.podiums, placeWord(d.podiums, "подиум", "подиума", "подиумов", "podium")],
      [`${d.ahead}/${d.compared}`, L("сезонов впереди напарника", "seasons ahead of teammate")]]));
    box.append(el("p", "summary", summaryText(groups, d.s, d.rating, new Set())));
    box.append(groupBars(groups, d.s, new Set()));

    const career = el("div", "block ruled");
    career.append(monoHead(L("Карьера", "Career")));
    const best = d.best.map(([year, rating, rank]) => `${year} — ${int(rating)} (${L(`${rank}-е место`, ord(rank))})`).join(", ");
    career.append(
      el("p", "hint", L(`Лучшие сезоны: ${best || "—"}.`, `Best seasons: ${best || "—"}.`)),
      el("p", "hint", L(`С дебюта: ${num(d.seasons, 1)} сезона в F1, впереди напарника в чемпионате — в ${d.ahead} из ${d.compared}.`,
        `Since the debut: ${num(d.seasons, 1)} seasons in F1, ahead of the teammate in the championship in ${d.ahead} of ${d.compared}.`)));
    if (d.records > 0) {
      career.append(el("p", "hint", L(`Рекорды F1: ${num(d.records, 1)} очка — корень из лет удержания по каждому из семи ` +
        "рекордов плюс бонус за побитый чужой рекорд.", `F1 records: ${num(d.records, 1)} points — the square root of years ` +
        "held for each of seven records, plus a bonus for breaking someone else's record.")));
    }
    const links = el("div", "card-links");
    if (linked) {
      const open = el("button", "link-btn", L(`Карточка за ${meta.period[0]}–${meta.period[1]} →`,
        `Card for ${meta.period[0]}–${meta.period[1]} →`));
      open.type = "button";
      open.addEventListener("click", () => {
        state.scope = PERIOD;
        state.compare = null;
        state.driver = d.card;
        render();
      });
      links.append(open);
    }
    links.append(shareButton(writeHash));
    box.append(career, links);
  }

  F1.rating = Object.assign(F1.rating || {}, { headBlock, recordStrip, renderDriver, renderEverDriver });
})(window.F1 = window.F1 || {});
