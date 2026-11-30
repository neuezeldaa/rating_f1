/* Карточка пилота: шапка, баллы, дуэли с напарниками, графики и «Подробнее». */
(function (F1) {
  "use strict";

  const {
    $, EN, EVER, EVER_KEY, L, PERIOD, SEASON_KEYS, country, dateRu, drivers, el, everState, groupBars,
    int, meta, monoHead, name, num, ord, plural, scopeGroups, statStrip, summaryText,
  } = F1.core;
  const { computeScope, gAdj, gNodes, linkText, oriented, precisionText, reliabilityText, state } = F1.engine;
  const {
    groupName, featureList, conditionsBlock, bioBlock, photoBlock, shareButton, compareBlock, historyTable,
    teammateBlock,
  } = F1.rating;
  const closeSheet = (...args) => F1.rating.closeSheet(...args);
  const drawRadar = (...args) => F1.rating.drawRadar(...args);
  const drawTrend = (...args) => F1.rating.drawTrend(...args);
  const everCountry = (...args) => F1.rating.everCountry(...args);
  const render = (...args) => F1.rating.render(...args);
  const roundsBlock = (...args) => F1.rating.roundsBlock(...args);

  // ---------- карточка пилота ----------
  const charts = [];
  function disposeCharts() {
    charts.forEach((c) => c.dispose());
    charts.length = 0;
  }
  // Дуэли с напарниками: в сводке — каждый напарник за весь период, в сезоне — счёт сезона.
  const H2H_TOP = 6;
  function h2hBlock(id, current, isPeriod) {
    const block = el("div", "block ruled");
    block.append(monoHead(L("Дуэли с напарниками", "Head-to-head with teammates")));
    const row = (label, won, lost, unit, title) => {
      const line = el("div", "h2h-row");
      if (title) line.title = title;
      const total = won + lost;
      const bar = el("div", "hbar");
      const part = el("span");
      part.style.width = `${total ? Math.round((100 * won) / total) : 0}%`;
      bar.append(part);
      bar.setAttribute("role", "img");
      bar.setAttribute("aria-label", `${won}:${lost}`);
      line.append(el("span", "hname", label), bar, el("span", "hval", unit));
      return line;
    };
    if (isPeriod) {
      const mates = (gAdj.get(id) || []).slice().sort((x, y) => y.edge.races - x.edge.races);
      const lines = [];
      for (const { to, edge } of mates) {
        const o = oriented(edge, id);
        const race = o.race && o.race[0] + o.race[1] > 0;
        const pair = race ? o.race : o.quali;
        if (!pair || pair[0] + pair[1] === 0) continue;
        const pct = Math.round((100 * pair[0]) / (pair[0] + pair[1]));
        lines.push(row(name(to), pair[0], pair[1], `${pct}% ${race ? L("гонок", "fin.") : L("квал.", "quali")}`,
          linkText(edge, id, to)));
      }
      if (!lines.length) return null;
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
      block.append(el("p", "hint", L("Доля гонок, где пилот финишировал выше напарника (когда финишировали оба).",
        "Share of races finished ahead of the teammate (when both finished).")));
      return block;
    }
    const tm = current.tm;
    if (!tm || (!tm.h2h_quali && !tm.h2h_race)) return null;
    const mates = (current.teammates || []).map(name).join(", ");
    if (tm.h2h_quali) {
      const [won, n] = tm.h2h_quali;
      block.append(row(L("Квалификации", "Qualifying"), won, n - won, `${won}:${n - won}`));
    }
    if (tm.h2h_race) {
      const [won, n] = tm.h2h_race;
      block.append(row(L("Гонки", "Races"), won, n - won, `${won}:${n - won}`));
    }
    if (mates) block.append(el("p", "hint", L(`Напарники в сезоне: ${mates}.`, `Teammates this season: ${mates}.`)));
    return block;
  }

  function closeButton() {
    const button = el("button", "sheet-close", "×");
    button.type = "button";
    button.setAttribute("aria-label", L("Закрыть", "Close"));
    button.addEventListener("click", closeSheet);
    return button;
  }

  function renderDriver() {
    const box = $("#driver");
    box.replaceChildren(closeButton());
    disposeCharts();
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

    // Шапка: фото, имя, команды, гонки и годы, главные факты
    const head = el("div", "driver-head");
    const title = el("div", "driver-title");
    const seasons = isPeriod ? current.seasons || [] : [];
    const years = isPeriod
      ? (seasons.length ? (seasons[0] === seasons[seasons.length - 1] ? `${seasons[0]}` : `${seasons[0]}–${seasons[seasons.length - 1]}`) : "")
      : L(`сезон ${state.scope}`, `${state.scope} season`);
    const races = `${current.starts} ${plural(current.starts, "гонка", "гонки", "гонок", "race")}`;
    const wins = Math.round(current.stats.wins);
    const podiums = Math.round(current.stats.podiums);
    const facts = [];
    if (isPeriod) {
      const titles = current.titles || [];
      facts.push(titles.length
        ? `${titles.length} ${plural(titles.length, "титул", "титула", "титулов", "title")} (${titles.join(", ")})`
        : L("без титулов", "no titles"));
    } else if (current.standing) {
      facts.push(current.champion ? L("чемпион", "champion")
        : L(`${current.standing}-й в чемпионате`, `${ord(current.standing)} in the championship`));
    }
    facts.push(`${wins} ${plural(wins, "победа", "победы", "побед", "win")}`,
      `${podiums} ${plural(podiums, "подиум", "подиума", "подиумов", "podium")}`);
    title.append(el("h2", null, driver.name),
      el("span", "meta", (current.teams || []).join(", ")),
      el("span", "meta", [races, years].filter(Boolean).join(" · ")),
      el("span", "meta", facts.join(" · ")), shareButton());
    const photo = photoBlock(driver.photo, driver.name);
    if (photo) head.append(photo.img);
    head.append(title);
    box.append(head);
    if (photo) box.append(photo.credit);

    // Место, балл, вилка
    box.append(statStrip([
      [L("Место", "Rank"), current.rankNow ? String(current.rankNow) : "—"],
      [L("Балл", "Score"), int(current.score)],
      [L("Вилка", "Likely range"), current.band ? `${int(current.band[0])}–${int(current.band[1])}` : "—", true],
    ]));
    box.append(el("p", "summary", summaryText(groups, current.s, current.score, zero)));
    box.append(groupBars(groups, current.s, zero));
    const h2h = h2hBlock(id, current, isPeriod);
    if (h2h) box.append(h2h);

    box.append(compareBlock(id, current, other));
    if (!isPeriod) roundsBlock(box, state.scope, id, other);

    const historyOf = (who) => SEASON_KEYS.slice().reverse()
      .map((key) => ({ season: Number(key), e: computeScope(key).byId.get(who) }))
      .filter((h) => h.e);
    const history = historyOf(id);
    if (history.length > 1) {
      const trend = el("div", "block ruled");
      trend.append(monoHead(L("По сезонам", "By season"), L("рейтинг сезона", "season rating")));
      const trendBox = el("div", "chart");
      trendBox.setAttribute("role", "img");
      trendBox.setAttribute("aria-label", L("Рейтинг по сезонам; значения — в таблице в блоке «Подробнее»",
        "Rating by season; values are in the table under “More”"));
      trend.append(trendBox);
      box.append(trend);
      drawTrend(trendBox, history, other ? { id: other.id, history: historyOf(other.id) } : null);
    }

    // Подробнее: биография, точность, профиль, признаки, таблица сезонов, дождь и трассы
    const more = el("details", "more");
    more.open = state.more;
    more.append(el("summary", null, L("Подробнее о пилоте", `More about ${driver.name}`)));
    const body = el("div", "more-body");
    more.append(body);
    const bio = EN ? driver.bio_en : driver.bio;
    if (bio) body.append(bioBlock(bio));
    const notes = el("div", "block");
    const facts2 = [country(driver.nationality)];
    if (driver.dob) facts2.push(L(`родился ${dateRu(driver.dob)}`, `born ${dateRu(driver.dob)}`));
    if (driver.debut) facts2.push(L(`дебют в F1 — ${driver.debut}`, `F1 debut ${driver.debut}`));
    notes.append(el("p", "hint", facts2.join(" · ")));
    const precision = precisionText(current);
    if (precision) notes.append(el("p", "hint", precision));
    const gn = gNodes.get(id);
    if (gn) {
      notes.append(el("p", "hint", L(
        `Надёжность сравнения с остальными пилотами: ${reliabilityText(gn)} · ` +
        `напарников ${gn.teammates}` + (gn.bridge_cut ? ` · «мост»: без него от сети отрываются пилотов — ${gn.bridge_cut}` : ""),
        `Reliability of comparison with other drivers: ${reliabilityText(gn)} · teammates ${gn.teammates}` +
        (gn.bridge_cut ? ` · “bridge”: without them ${gn.bridge_cut} drivers split off the network` : ""))));
    }
    body.append(notes);

    const profile = el("div", "block");
    profile.append(monoHead(L("Профиль по группам", "Profile by group")));
    const radarBox = el("div", "chart radar");
    radarBox.setAttribute("role", "img");
    const radarText = (e) => groups.map((g) => `${g.name} ${int(e.s[g.id])}`).join(", ");
    radarBox.setAttribute("aria-label", `${L("Баллы по группам", "Group scores")}: ${radarText(current)}` +
      (other ? `. ${name(other.id)}: ${radarText(other)}` : ""));
    profile.append(radarBox);
    body.append(profile);
    body.append(featureList(groups, current));
    if (history.length) {
      const table = el("div", "block");
      table.append(monoHead(L("Сезоны", "Seasons")), historyTable(history));
      body.append(table);
    }
    const conditions = conditionsBlock(id, current);
    if (conditions) body.append(conditions);
    const tmSeason = isPeriod ? history[history.length - 1] : history.find((h) => String(h.season) === state.scope);
    if (tmSeason && tmSeason.e.tm) body.append(teammateBlock(tmSeason));
    box.append(more);
    // Профиль рисуется, только когда блок раскрыт: скрытому графику неоткуда взять размер.
    let drawn = false;
    const drawProfile = () => {
      if (drawn || !more.open) return;
      drawn = true;
      drawRadar(radarBox, groups, current, other);
    };
    more.addEventListener("toggle", () => { state.more = more.open; drawProfile(); });
    drawProfile();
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
    const head = el("div", "driver-head");
    const title = el("div", "driver-title");
    const land = EN ? everCountry(d.country_id) : d.country;
    const span = d.years[0] === d.years[1] ? `${d.years[0]}` : `${d.years[0]}–${d.years[1]}`;
    const facts = [
      d.titles.length ? `${d.titles.length} ${plural(d.titles.length, "титул", "титула", "титулов", "title")} (${d.titles.join(", ")})`
        : L("без титулов", "no titles"),
      `${d.wins} ${plural(d.wins, "победа", "победы", "побед", "win")}`,
      `${d.podiums} ${plural(d.podiums, "подиум", "подиума", "подиумов", "podium")}`,
      `${d.poles} ${plural(d.poles, "поул", "поула", "поулов", "pole")}`,
    ];
    title.append(el("h2", null, d.name),
      el("span", "meta", [land, span].filter(Boolean).join(" · ")),
      el("span", "meta", `${d.starts} ${plural(d.starts, "гонка", "гонки", "гонок", "race")}`),
      el("span", "meta", facts.join(" · ")), shareButton());
    const photo = linked ? photoBlock(linked.photo, d.name) : null;
    if (photo) head.append(photo.img);
    head.append(title);
    box.append(head);
    if (photo) box.append(photo.credit);

    box.append(statStrip([
      [L("Место", "Rank"), String(d.rank)],
      [L("Балл", "Score"), int(d.rating)],
      [L("Титулы", "Titles"), String(d.titles.length)],
    ]));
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
    if (linked) {
      const open = el("button", "link-btn", L(`Полная карточка за ${meta.period[0]}–${meta.period[1]} →`,
        `Full card for ${meta.period[0]}–${meta.period[1]} →`));
      open.type = "button";
      open.addEventListener("click", () => {
        state.scope = PERIOD;
        state.compare = null;
        state.driver = d.card;
        render();
      });
      career.append(open);
    }
    box.append(career);
  }

  F1.rating = Object.assign(F1.rating || {}, {
    charts, disposeCharts, H2H_TOP, h2hBlock, closeButton, renderDriver, renderEverDriver,
  });
})(window.F1 = window.F1 || {});
