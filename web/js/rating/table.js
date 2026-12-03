/* Таблица рейтинга: строки охвата и «Всех времён», тёплые ячейки групп, сортировка и выбор пилота. */
(function (F1) {
  "use strict";

  const {
    $, DESKTOP, EN, EVER, EVER_KEY, EVER_TOP, L, PERIOD, el, everState, int, meta, meter, name,
    plural, ramp, scopeGroups, scopes, teamColor,
  } = F1.core;
  const { DRAWS, TIE_P, TOP_N, computeScope, defaultWeights, isDefaultWeights, share, state } = F1.engine;
  const { ABBR, groupName, writeHash } = F1.rating;
  const everCountry = (...args) => F1.rating.everCountry(...args);
  const renderDriver = (...args) => F1.rating.renderDriver(...args);

  // ---------- строки ----------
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
    const { entries, w } = computeScope(key);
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
      zero: new Set(groups.filter((g) => !((w[g.id] || 0) > 0)).map((g) => g.id)),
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
      zero: new Set(),
      setSort: (id) => { everState.sort = id; renderTable(); },
      toggle: () => { everState.expanded = !everState.expanded; },
      select: (id) => { everState.open = id; renderTable(); renderDriver(); writeHash(); revealCard(); },
      hidden: 0,
    };
  }

  // ---------- шапка таблицы ----------
  // Сортировка: балл, группа или (все времена) счётчик. Повторное нажатие возвращает порядок по баллу.
  function renderHead(view, ever, strip) {
    const head = $("#ranking-head");
    head.replaceChildren();
    const sorter = (label, id, title) => {
      const button = el("button", null, label);
      button.type = "button";
      button.title = title || "";
      if (view.sort === id) button.setAttribute("aria-sort", "descending");
      button.addEventListener("click", () => view.setSort(view.sort === id ? "score" : id));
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
    const heatHead = cell("h-heat");
    heatHead.style.gridTemplateColumns = strip;
    for (const g of view.groups) {
      const title = (g.about ? `${g.name}: ${g.about}` : g.name) + L(" — сортировать по этой группе", " — sort by this group");
      heatHead.append(sorter(ABBR[g.id] || g.name.slice(0, 3), `g:${g.id}`, title));
    }
    for (const [id, label, title] of view.stats) heatHead.append(sorter(label, id, title));
    const print = cell("h-print", L("Профиль", "Profile"));
    print.title = L("Высота столбика — балл группы", "Height of each bar — group score");
    head.append(rankHead, cell("h-driver", L("Пилот", "Driver")),
      cell("h-score", sorter(L("Балл", "Score"), "score",
        L("0–100: 50 — средний пилот, +15 за каждое стандартное отклонение", "0–100: 50 is an average driver, +15 per standard deviation"))),
      cell("h-bar"), heatHead, print);
    const sortNote = $("#ranking-legend");
    const group = view.groups.find((g) => view.sort === `g:${g.id}`);
    sortNote.textContent = group
      ? L(`Сортировка: «${group.name}» · нажмите ещё раз, чтобы вернуть`, `Sorted by ${group.name.toLowerCase()} · click again to reset`)
      : L("Нажмите на группу, чтобы отсортировать по ней", "Click a group to sort by it");
  }

  // ---------- ячейки строки ----------
  function rankCell(r) {
    const rank = el("span", "c-rank");
    rank.setAttribute("role", "cell");
    if (r.tie) {
      const tie = el("span", "tie", "≈");
      tie.title = r.tie;
      rank.append(tie);
    }
    rank.append(String(r.rank ?? "—"));
    if (r.rankTitle) rank.title = r.rankTitle;
    return rank;
  }

  function driverCell(r) {
    const driver = el("div", "c-driver");
    driver.setAttribute("role", "cell");
    const stripe = el("span", "stripe");
    const color = teamColor(r.team);
    if (color) stripe.style.background = color;
    const button = el("button", "dname", r.name);
    button.type = "button";
    driver.append(stripe, button);
    if (r.delta) {
      const places = Math.abs(r.delta);
      const delta = el("span", `delta-inline ${r.delta > 0 ? "up" : "down"}`, r.delta > 0 ? `▲${r.delta}` : `▼${places}`);
      delta.title = L(`${places} ${plural(places, "место", "места", "мест")} ${r.delta > 0 ? "вверх" : "вниз"} ` +
        "относительно «Сбалансированного» набора",
        `${places} ${plural(places, "", "", "", "place")} ${r.delta > 0 ? "up" : "down"} vs Balanced`);
      driver.append(delta);
    }
    driver.append(el("span", "dteams", r.sub));
    driver.title = `${r.name} · ${r.sub}`;
    return driver;
  }

  function barCell(r) {
    const cell = el("div", "c-bar");
    cell.setAttribute("role", "cell");
    const label = L(`Балл ${Math.round(r.score)} из 100`, `Score ${Math.round(r.score)} of 100`) +
      (r.band ? L(`, вилка ${int(r.band[0])}–${int(r.band[1])}`, `, range ${int(r.band[0])}–${int(r.band[1])}`) : "");
    const bar = meter(r.score, label, r.band);
    if (r.band) bar.title = L(`Вилка балла ${int(r.band[0])}–${int(r.band[1])}`, `Score range ${int(r.band[0])}–${int(r.band[1])}`);
    cell.append(bar);
    return cell;
  }

  // Ячейки групп: цвет — балл относительно показанных пилотов. На узком экране — столбики.
  function heatCells(r, view, range, strip) {
    const heat = el("div", "c-heat");
    heat.setAttribute("role", "cell");
    heat.style.gridTemplateColumns = strip;
    const print = el("div", "c-print");
    print.setAttribute("role", "cell");
    for (const g of view.groups) {
      const v = r.s[g.id];
      const [lo, hi] = range[g.id];
      const t = v == null || !(hi > lo) ? 0 : (v - lo) / (hi - lo);
      const dim = view.zero.has(g.id);
      const color = dim ? "var(--control)" : ramp(0.08 + 0.92 * t);
      const title = `${g.name}: ${v == null ? "—" : int(v)}`;
      const sorted = view.sort === `g:${g.id}` ? " sorted" : "";
      const box = el("span", `cell${sorted}`, v == null ? "—" : int(v));
      box.style.background = color;
      box.style.color = dim ? "var(--disabled)" : t > 0.6 ? "#0b0c0e" : t > 0.35 ? "#ffffff" : "#cfccc6";
      if (t > 0.85 && !dim) box.style.fontWeight = "600";
      box.title = title;
      heat.append(box);
      const bar = el("span", sorted.trim());
      bar.style.height = `${v == null ? 0 : Math.max(8, v)}%`;
      bar.style.background = color;
      bar.title = title;
      print.append(bar);
    }
    (r.stats || []).forEach((v, i) => {
      const box = el("span", "cell stat", String(v));
      box.title = `${view.stats[i][2]}: ${v}`;
      heat.append(box);
    });
    return [heat, print];
  }

  function renderTable() {
    const ever = state.scope === EVER_KEY;
    const view = ever ? everView() : scopeView();
    const { rows, groups, stats } = view;
    const strip = `repeat(${groups.length + stats.length}, minmax(0, 1fr))`;
    renderHead(view, ever, strip);

    // Свёрнутая таблица: первые строки; выбранный пилот остаётся виден, даже если он ниже.
    let shown = rows;
    let pinned = null;
    if (!view.expanded && rows.length > view.top) {
      shown = rows.slice(0, view.top);
      pinned = rows.slice(view.top).find((r) => r.id === view.selected) || null;
    }
    const visible = pinned ? [...shown, pinned] : shown;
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
      const value = el("span", "c-val", int(r.score));
      value.setAttribute("role", "cell");
      row.append(rankCell(r), driverCell(r), value, barCell(r), ...heatCells(r, view, range, strip));
      row.addEventListener("click", () => view.select(r.id));
      body.append(row);
    }
    renderFoot(view, ever, rows);
  }

  // Под таблицей: «Показать всех» и шкала цвета ячеек.
  function renderFoot(view, ever, rows) {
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
      el("span", null, L("Балл группы среди показанных", "Group score, relative to this field")),
      el("span", "mono", L("ниже", "low")), el("span", "ramp"), el("span", "mono", L("выше", "high")));
    legend.querySelector(".ramp").style.background = `linear-gradient(90deg, ${ramp(0)}, ${ramp(0.5)}, ${ramp(1)})`;
  }

  // В одной колонке карточка стоит под таблицей — прокрутим к ней.
  function revealCard() {
    if (!DESKTOP.matches) $("#driver").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function selectDriver(id) {
    if (id !== state.driver) state.compare = null;
    state.driver = id;
    renderTable();  // в свёрнутой таблице выбранный пилот может быть ниже топа — дорисуем его строку
    renderDriver();
    writeHash();
    revealCard();
  }

  F1.rating = Object.assign(F1.rating || {}, {
    baseRankCache, baseRanks, scopeView, everView, renderTable, selectDriver,
  });
})(window.F1 = window.F1 || {});
