/* Таблица рейтинга: строки охвата и «Всех времён», сортировка и выбор пилота. */
(function (F1) {
  "use strict";

  const {
    $, DESKTOP, EN, EVER, EVER_KEY, EVER_TOP, GROUP_EN, L, MOBILE, PERIOD, el, everState, int, meta, name,
    plural, ramp, scopeGroups, scopes, teamColor,
  } = F1.core;
  const { DRAWS, TIE_P, TOP_N, computeScope, defaultWeights, isDefaultWeights, share, state } = F1.engine;
  const { writeHash } = F1.rating;
  const everCountry = (...args) => F1.rating.everCountry(...args);
  const renderDriver = (...args) => F1.rating.renderDriver(...args);
  const renderMobileBar = (...args) => F1.rating.renderMobileBar(...args);

  // ---------- таблица рейтинга ----------
  // Короткие подписи: три буквы — в шапке цветной полосы, подлиннее — на осях профиля.
  const ABBR = EN
    ? { results: "Res", above_car: "Car", quali: "Qua", pace: "Pac", racecraft: "Rcr", clean: "Cln", teammate: "Tm",
      dotd: "Fan", career: "Crr" }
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

  // Места при «Сбалансированном» наборе — чтобы показать, кого текущие веса подняли или опустили.
  const baseRankCache = new Map();
  function baseRanks(key) {
    if (!baseRankCache.has(key)) {
      const base = computeScope(key, defaultWeights(key === PERIOD));
      baseRankCache.set(key, new Map(base.entries.filter((e) => e.rankNow).map((e) => [e.id, e.rankNow])));
    }
    return baseRankCache.get(key);
  }

  // Строки таблицы для обычного охвата: сортировка, стрелки ▲▼, вилки.
  function scopeView() {
    const key = state.scope;
    const { entries } = computeScope(key);
    const groups = scopeGroups(key);
    if (!["score", ...groups.map((g) => `g:${g.id}`)].includes(state.sort)) state.sort = "score";
    const value = (e) => (state.sort === "score" ? e.score : e.s[state.sort.slice(2)] ?? -1);
    const listed = entries.filter((e) => state.showAll || e.eligible);
    listed.sort((a, b) => value(b) - value(a) || b.score - a.score);
    const base = isDefaultWeights() ? null : baseRanks(key);
    const level = Math.round(100 * meta.interval);
    const rows = listed.map((e) => ({
      id: e.id,
      rank: e.rankNow,
      tie: state.sort === "score" && e.prev && e.prev.p < TIE_P
        ? L(`Почти не отличается от пилота выше: ${name(e.prev.id)} впереди ${share(e.prev.p)}`,
          `Barely different from the driver above: ${name(e.prev.id)} ahead ${share(e.prev.p)}`) : null,
      rankTitle: e.rankBand && e.rankBand[0] !== e.rankBand[1]
        ? L(`Место в ${level}% пересчётов: ${e.rankBand[0]}–${e.rankBand[1]}`,
          `Place in ${level}% of resamples: ${e.rankBand[0]}–${e.rankBand[1]}`) : null,
      delta: base && e.rankNow && base.get(e.id) ? base.get(e.id) - e.rankNow : 0,
      name: name(e.id),
      sub: e.teams.join(", ") + (e.eligible ? "" : ` · ${e.starts} ${plural(e.starts, "гонка", "гонки", "гонок", "race")}`),
      team: e.team,
      score: e.score,
      band: e.band,
      s: e.s,
      eligible: e.eligible,
    }));
    return {
      rows, groups, stats: [], sort: state.sort, top: TOP_N, expanded: state.expanded, selected: state.driver,
      setSort: (id) => { state.sort = id; renderTable(); },
      toggle: () => { state.expanded = !state.expanded; },
      select: (id) => selectDriver(id),
      hidden: state.showAll ? 0 : entries.filter((e) => !e.eligible).length,
    };
  }

  // Строки таблицы «Все времена»: те же столбцы, группы модели всех времён и три счётчика.
  function everView() {
    const stats = [
      ["titles", L("Тит", "Ttl"), L("Титулы", "Titles"), (d) => d.titles.length],
      ["wins", L("Поб", "Win"), L("Победы", "Wins"), (d) => d.wins],
      ["starts", L("Гон", "Rcs"), L("Гонки", "Races"), (d) => d.starts],
    ];
    const groups = EVER.groups.map((g) => ({ id: g.id, name: groupName(g), about: "" }));
    const sorts = ["score", ...groups.map((g) => `g:${g.id}`), ...stats.map(([id]) => id)];
    if (!sorts.includes(everState.sort)) everState.sort = "score";
    const stat = stats.find(([id]) => id === everState.sort);
    const value = (d) => (everState.sort === "score" ? d.rating : stat ? stat[3](d) : d.s[everState.sort.slice(2)]);
    const listed = EVER.drivers.slice().sort((a, b) => value(b) - value(a) || a.rank - b.rank);
    const rows = listed.map((d) => ({
      id: d.id, rank: d.rank, tie: null, rankTitle: null, delta: 0, name: d.name,
      sub: `${d.years[0]}–${d.years[1]}` + ((EN ? everCountry(d.country_id) : d.country) ? ` · ${EN ? everCountry(d.country_id) : d.country}` : ""),
      team: d.team, score: d.rating, band: null, s: d.s, eligible: true, stats: stats.map(([, , , get]) => get(d)),
    }));
    return {
      rows, groups, stats, sort: everState.sort, top: EVER_TOP, expanded: everState.expanded, selected: everState.open,
      setSort: (id) => { everState.sort = id; renderTable(); },
      toggle: () => { everState.expanded = !everState.expanded; },
      select: (id) => { everState.open = id; renderTable(); renderDriver(); renderMobileBar(); writeHash(); },
      hidden: 0,
    };
  }

  function renderTable() {
    const ever = state.scope === EVER_KEY;
    const view = ever ? everView() : scopeView();
    const { rows, groups, stats } = view;
    const cells = groups.length + stats.length;
    const strip = `repeat(${cells}, minmax(0, 1fr))`;

    // Шапка: сортировка — по баллу, по группе или (все времена) по счётчику.
    const head = $("#ranking-head");
    head.replaceChildren();
    const sorter = (label, id, title) => {
      const button = el("button", null, label);
      button.type = "button";
      if (title) button.title = title;
      if (view.sort === id) button.setAttribute("aria-sort", "descending");
      button.addEventListener("click", () => view.setSort(id));
      return button;
    };
    const cell = (cls, child) => {
      const node = el("span", cls);
      node.setAttribute("role", "columnheader");
      if (child != null) node.append(child);
      return node;
    };
    const level = Math.round(100 * meta.interval);
    const rankHead = cell("h-rank", "#");
    if (!ever && DRAWS[state.scope]) {
      rankHead.title = L(`«≈» — порядок с пилотом строкой выше держится меньше чем в ${Math.round(100 * TIE_P)}% ` +
        `пересчётов. Диапазон мест в ${level}% пересчётов — в подсказке к месту.`,
        `“≈” — the order with the row above holds in fewer than ${Math.round(100 * TIE_P)}% of resamples. ` +
        `Hover a place for its range in ${level}% of resamples.`);
    }
    const deltaHead = cell("h-delta", "");
    if (!ever) {
      deltaHead.title = L("▲▼ — на сколько мест пилот выше или ниже, чем при «Сбалансированном» наборе весов",
        "▲▼ — how many places the driver gains or loses versus the Balanced weights");
    }
    const heatHead = cell("h-heat");
    heatHead.style.gridTemplateColumns = strip;
    for (const g of groups) heatHead.append(sorter(ABBR[g.id] || g.name.slice(0, 3), `g:${g.id}`, g.about ? `${g.name}: ${g.about}` : g.name));
    for (const [id, label, title] of stats) heatHead.append(sorter(label, id, title));
    head.append(rankHead, deltaHead, cell("h-driver", L("Пилот", "Driver")),
      cell("h-score", sorter(L("Балл", "Score"), "score",
        L("0–100: 50 — средний пилот, +15 за каждое стандартное отклонение", "0–100: 50 is an average driver, +15 per standard deviation"))),
      heatHead);

    // Свёрнутая таблица: первые строки; выбранный пилот остаётся виден, даже если он ниже.
    let shown = rows;
    let pinned = null;
    if (!view.expanded && rows.length > view.top) {
      shown = rows.slice(0, view.top);
      pinned = rows.slice(view.top).find((r) => r.id === view.selected) || null;
    }
    const visible = pinned ? [...shown, pinned] : shown;
    // Цвет ячейки — балл группы относительно показанных пилотов.
    const range = {};
    for (const g of groups) {
      const values = visible.map((r) => r.s[g.id]).filter((v) => v != null);
      range[g.id] = [Math.min(...values), Math.max(...values)];
    }

    const body = $("#ranking-body");
    body.replaceChildren();
    for (const r of visible) {
      if (r === pinned) body.append(el("div", "rank-gap", "…"));
      const row = el("div", `rank-row${r.id === view.selected ? " selected" : ""}${r.eligible ? "" : " ineligible"}`);
      row.setAttribute("role", "row");
      row.dataset.id = r.id;

      const rank = el("span", "c-rank");
      rank.setAttribute("role", "cell");
      if (r.tie) {
        const tie = el("span", "tie", "≈");
        tie.title = r.tie;
        rank.append(tie);
      }
      rank.append(String(r.rank ?? "—"));
      if (r.rankTitle) rank.title = r.rankTitle;

      const deltaText = r.delta > 0 ? `▲${r.delta}` : r.delta < 0 ? `▼${-r.delta}` : "";
      const deltaClass = r.delta > 0 ? " up" : r.delta < 0 ? " down" : "";
      const delta = el("span", `c-delta${deltaClass}`, deltaText);
      delta.setAttribute("role", "cell");
      if (deltaText) {
        delta.title = L(`${Math.abs(r.delta)} ${plural(Math.abs(r.delta), "место", "места", "мест")} ` +
          `${r.delta > 0 ? "вверх" : "вниз"} относительно «Сбалансированного» набора`,
          `${Math.abs(r.delta)} ${plural(Math.abs(r.delta), "", "", "", "place")} ${r.delta > 0 ? "up" : "down"} vs Balanced`);
      }

      const driver = el("div", "c-driver");
      driver.setAttribute("role", "cell");
      const stripe = el("span", "stripe");
      const color = teamColor(r.team);
      if (color) stripe.style.background = color;
      const button = el("button", "dname", r.name);
      button.type = "button";
      driver.append(stripe, button, el("span", `delta-inline${deltaClass}`, deltaText), el("span", "dteams", r.sub));
      driver.title = `${r.name} · ${r.sub}`;

      const value = el("span", "c-val", int(r.score));
      value.setAttribute("role", "cell");
      const barCell = el("div", "c-bar");
      barCell.setAttribute("role", "cell");
      const bar = el("div", "sbar");
      bar.setAttribute("role", "img");
      bar.setAttribute("aria-label", L(`Балл ${Math.round(r.score)} из 100`, `Score ${Math.round(r.score)} of 100`) +
        (r.band ? L(`, вилка ${int(r.band[0])}–${int(r.band[1])}`, `, range ${int(r.band[0])}–${int(r.band[1])}`) : ""));
      const fill = el("div", "fill");
      fill.style.width = `${Math.max(0, Math.min(100, r.score))}%`;
      bar.append(fill, el("div", "tick"));
      if (r.band) {
        const whisker = el("div", "whisker");
        whisker.style.left = `${r.band[0]}%`;
        whisker.style.width = `${Math.max(0, r.band[1] - r.band[0])}%`;
        bar.append(whisker);
        bar.title = L(`Вилка балла ${int(r.band[0])}–${int(r.band[1])}`, `Score range ${int(r.band[0])}–${int(r.band[1])}`);
      }
      barCell.append(bar);

      const heat = el("div", "c-heat");
      heat.setAttribute("role", "cell");
      heat.style.gridTemplateColumns = strip;
      for (const g of groups) {
        const v = r.s[g.id];
        const [lo, hi] = range[g.id];
        const t = v == null || !(hi > lo) ? 0 : (v - lo) / (hi - lo);
        const box = el("span", "cell", v == null ? "—" : int(v));
        box.style.background = ramp(t);
        box.style.color = t > 0.55 ? "#0b0c0e" : "#cfccc6";
        if (t > 0.85) box.style.fontWeight = "600";
        box.title = `${g.name}: ${v == null ? "—" : int(v)}`;
        heat.append(box);
      }
      (r.stats || []).forEach((v, i) => {
        const box = el("span", "cell stat", String(v));
        box.title = `${stats[i][2]}: ${v}`;
        heat.append(box);
      });

      row.append(rank, delta, driver, value, barCell, heat);
      row.addEventListener("click", () => view.select(r.id));
      body.append(row);
    }

    // Под таблицей: «Показать всех» (вместо галочки над таблицей) и шкала цветной полосы.
    const more = $("#table-more");
    more.replaceChildren();
    if (rows.length > view.top) {
      const button = el("button", "more-btn", view.expanded
        ? L(`Свернуть до топ-${view.top}`, `Collapse to top ${view.top}`)
        : L(`Показать всех: ${rows.length} ${plural(rows.length, "пилот", "пилота", "пилотов")}`, `Show all ${rows.length} drivers`));
      button.type = "button";
      button.setAttribute("aria-expanded", String(view.expanded));
      button.addEventListener("click", () => {
        view.toggle();
        renderTable();
        if (view.expanded) $("#ranking-title").scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
      more.append(button);
    }
    if (!ever) {
      const min = state.scope === PERIOD ? meta.min_starts.period : meta.min_starts.season;
      const few = scopes[state.scope].filter((e) => !e.eligible).length;
      if (few) {
        const toggle = el("button", "link-btn", state.showAll
          ? L(`Скрыть пилотов, у которых меньше ${min} гонок`, `Hide drivers with fewer than ${min} races`)
          : L(`Показать ещё ${few} — у кого меньше ${min} гонок`, `Show ${few} more with fewer than ${min} races`));
        toggle.type = "button";
        toggle.addEventListener("click", () => {
          state.showAll = !state.showAll;
          if (state.showAll) state.expanded = true;
          renderTable();
        });
        more.append(toggle);
      }
    }
    const legend = $("#heat-legend");
    legend.replaceChildren(
      el("span", null, L("Балл группы относительно показанных пилотов", "Group score, relative to this field")),
      el("span", "mono", L("ниже", "low")), el("span", "ramp"), el("span", "mono", L("выше", "high")));
    legend.querySelector(".ramp").style.background = `linear-gradient(90deg, ${ramp(0)}, ${ramp(0.5)}, ${ramp(1)})`;
  }

  // options.scroll = false — не прокручивать к карточке (клик по графу не должен уводить страницу вверх).
  function selectDriver(id, options = {}) {
    if (id !== state.driver) state.compare = null;
    state.driver = id;
    renderTable();  // в свёрнутой таблице выбранный пилот может быть ниже топа — дорисуем его строку
    renderDriver();
    renderMobileBar();
    writeHash();
    // одна колонка (планшет): карточка под таблицей — прокрутим к ней; на телефоне она открывается листом
    if (options.scroll !== false && !DESKTOP.matches && !MOBILE.matches) {
      $("#driver").scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  F1.rating = Object.assign(F1.rating || {}, {
    ABBR, SHORT, groupName, baseRankCache, baseRanks, scopeView, everView, renderTable, selectDriver,
  });
})(window.F1 = window.F1 || {});
