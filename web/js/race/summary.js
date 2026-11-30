/* Итоги гонки: расшифровка строки по группам, герои и факты гонки. */
(function (F1) {
  "use strict";

  const { meta, num, int, pct, signed, name, teamColor, monoHead, meter, L, el } = F1.core;
  const { state, weightsFor } = F1.engine;
  const { live, family, placeText, pointsText, columns, dnfReason, routes } = F1.race;

  // ---------- итоги гонки ----------
  // Расшифровка строки по группам — те же полосы, что в карточке пилота: 50 + 15·g.
  function groupsBlock(data, g) {
    const box = el("div", "race-groups");
    box.append(monoHead(L("По группам", "By group"), L("к среднему (50)", "vs average (50)")));
    const weights = weightsFor(false);
    const groupsMeta = meta.groups || [];
    let shown = 0;
    data.groups.forEach((id, i) => {
      const value = g[i];
      if (value == null || !Number.isFinite(value)) return;
      const meta = groupsMeta.find((item) => item.id === id) || { id, name: id, about: "" };
      const score = Math.max(0, Math.min(100, 50 + 15 * value));
      const zero = !(Number(weights[id]) > 0);
      const row = el("div", `gbar${zero ? " zero" : ""}`);
      row.title = (meta.about ? `${meta.name}: ${meta.about}` : meta.name) +
        (zero ? L(" (сейчас в итог не входит)", " (not in the total now)") : "");
      const d = Math.max(-50, Math.min(50, 15 * value));
      const track = el("div", "gtrack");
      track.setAttribute("role", "img");
      track.setAttribute("aria-label", `${meta.name}: ${int(score)}`);
      const fill = el("div", `gfill ${d >= 0 ? "pos" : "neg"}`);
      fill.style.left = `${d >= 0 ? 50 : 50 + d}%`;
      fill.style.width = `${Math.abs(d)}%`;
      track.append(fill);
      row.append(el("span", "gname", meta.name), track, el("span", "gval", int(score)));
      box.append(row);
      shown += 1;
    });
    if (!shown) box.append(el("p", "hint muted", L("Нет данных по группам.", "No group data.")));
    return box;
  }

  function resultsCard(data, race, scores) {
    const C = columns(data);
    const card = el("section", "race-card race-results");
    const head = el("div", "sec-head");
    head.append(el("h3", null, L("Итоги гонки", "Race results")),
      el("span", "hint", L("Нажмите на строку — расшифровка по группам.",
        "Click a row for the group breakdown.")));
    card.append(head);

    const table = el("table", "race-table");
    const headRow = el("tr");
    const th = (text, className, title) => {
      const cell = el("th", className, text);
      if (title) cell.title = title;
      return cell;
    };
    headRow.append(
      th(L("№", "#"), "race-th-pos"),
      th(L("Пилот", "Driver")),
      th(L("Старт", "Grid"), "num"),
      th(L("Оценка", "Rating"), "race-th-score",
        L("50 — средняя гонка сезона при текущих весах; полоса — балл от 0 до 100",
          "50 is an average race of the season at the current weights; the bar is the score from 0 to 100")),
      th(L("Очки", "Points"), "num"),
    );
    const thead = el("thead");
    thead.append(headRow);
    table.append(thead);

    const tbody = el("tbody");
    const nodes = new Map();
    let current = null;

    function openBreakdown(node) {
      if (!node.ex.dataset.built) {
        node.ex.firstChild.append(groupsBlock(data, node.g));
        node.ex.dataset.built = "1";
      }
      node.ex.hidden = false;
      node.tr.classList.add("selected");
    }
    function closeAll() {
      for (const node of nodes.values()) {
        node.tr.classList.remove("selected");
        node.ex.hidden = true;
      }
    }
    function choose(id) {
      const node = nodes.get(id);
      if (!node) return;
      if (current === id) {
        closeAll();
        current = null;
        live.openDriver = null;
        state.race.driver = null;
        routes.write();
        if (live.progressSync) live.progressSync();
        return;
      }
      closeAll();
      current = id;
      live.openDriver = id;
      openBreakdown(node);
      state.race.driver = id;
      routes.write();
      if (live.progressSync) live.progressSync();
    }

    race.rows.forEach((row, i) => {
      const id = data.drivers[row[C.driver]];
      const team = data.teams[row[C.team]];
      const place = row[C.finish];
      const score = scores[i];

      const tr = el("tr", "race-row");
      tr.tabIndex = 0;
      tr.dataset.driver = id;

      const placeCell = el("td", "race-pos");
      placeCell.append(el("span", place == null ? "race-pos-dnf" : "race-pos-num",
        place == null ? L("сход", "DNF") : int(place)));
      if (place == null) placeCell.title = dnfReason(row, C);

      const driverCell = el("td");
      const driverBox = el("div", "race-drv");
      const stripe = el("span", "stripe");
      const color = teamColor(team);
      if (color) stripe.style.background = color;
      driverBox.append(stripe, el("span", "race-name", name(id)));
      if (row[C.partial]) driverBox.append(el("span", "badge", L("по части гонки", "part race")));
      driverCell.append(driverBox);
      if (place == null) driverCell.append(el("span", "race-why", dnfReason(row, C)));

      const gridCell = el("td", "num", row[C.grid] == null ? "—" : int(row[C.grid]));

      const scoreCell = el("td", "race-score-cell");
      if (score == null) {
        scoreCell.textContent = "—";
      } else {
        const top = el("div", "race-score-top");
        top.append(el("span", "race-val", num(score, 1)),
          el("span", "race-score-sub", L("из 100", "of 100")));
        scoreCell.append(top, meter(score, L(`Оценка ${name(id)}: ${int(score)} из 100`,
          `Rating for ${name(id)}: ${int(score)} of 100`)));
      }

      const pointsCell = el("td", "num", row[C.points] == null ? "—" : pointsText(row[C.points]));

      tr.append(placeCell, driverCell, gridCell, scoreCell, pointsCell);
      const ex = el("tr", "race-expand");
      ex.hidden = true;
      const wide = el("td");
      wide.colSpan = 5;
      ex.append(wide);

      nodes.set(id, { tr, ex, g: (race.g || [])[i] || [] });
      tr.addEventListener("click", () => choose(id));
      tr.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          choose(id);
        }
      });
      tbody.append(tr, ex);
    });

    table.append(tbody);
    const wrap = el("div", "race-table-wrap");
    wrap.append(table);
    card.append(wrap);

    if (live.openDriver && nodes.has(live.openDriver)) {
      current = live.openDriver;
      openBreakdown(nodes.get(live.openDriver));
    }
    return card;
  }

  // ---------- герои гонки ----------
  // Объяснения — по правилам race_analysis.race_heroes: герой и недооценённый — лучшие по
  // выступлению относительно машины (nocar), разочарование — худший points_above_car.
  function heroWhy(kind, row, C) {
    const nocar = row[C.nocar];
    const above = row[C.points_above_car];
    const place = placeText(row[C.finish]);
    if (kind === "hero") {
      if (nocar == null) return L(`Лучше всех провёл гонку: ${place}.`, `The strongest drive: ${place}.`);
      return L(`Лучше всех провёл гонку относительно машины (${signed(nocar, 2)}): ${place}.`,
        `The strongest drive relative to the car (${signed(nocar, 2)}): ${place}.`);
    }
    if (kind === "disappointment") {
      const gap = above == null ? "" : L(`Очков сверх ожиданий машины: ${signed(above, 1)}. `,
        `Points above the car's expectation: ${signed(above, 1)}. `);
      const duel = row[C.mate_finish] === 0 ? L("Проиграл напарнику.", "Lost to the teammate.")
        : L("Дуэли с напарником не было.", "No duel with the teammate.");
      return gap + duel;
    }
    if (kind === "underrated") {
      if (nocar == null) return L(`В тройке лучших относительно машины, но ${place}.`,
        `In the top three relative to the car, but ${place}.`);
      return L(`В тройке лучших относительно машины (${signed(nocar, 2)}), но ${place}.`,
        `In the top three relative to the car (${signed(nocar, 2)}), but ${place}.`);
    }
    return L(`Выбор болельщиков; ${place}.`, `The fans' choice; ${place}.`);
  }

  function heroesCard(data, race) {
    const C = columns(data);
    const card = el("section", "race-card race-heroes-card");
    card.append(el("h3", null, L("Герои гонки", "Heroes of the race")));
    const heroes = race.heroes || {};
    const roles = [
      ["hero", L("Герой гонки", "Hero of the race")],
      ["disappointment", L("Главное разочарование", "Biggest disappointment")],
      ["underrated", L("Недооценённое выступление", "Underrated drive")],
      ["dotd", L("Гонщик дня по голосованию болельщиков", "Driver of the Day, fans' vote")],
    ];
    let shown = 0;
    for (const [kind, label] of roles) {
      const index = heroes[kind];
      if (index == null) continue;
      const id = data.drivers[index];
      if (!id) continue;
      const rowIndex = race.rows.findIndex((row) => row[C.driver] === index);
      const row = rowIndex >= 0 ? race.rows[rowIndex] : null;

      const item = el("div", "race-hero");
      item.append(el("span", "race-hero-role", label));
      const nameLine = el("div", "race-hero-name");
      const stripe = el("span", "stripe");
      const team = row && row[C.team] != null ? data.teams[row[C.team]] : null;
      const color = teamColor(team);
      if (color) stripe.style.background = color;
      nameLine.append(stripe, el("span", null, family(id)));
      item.append(nameLine);
      if (row) item.append(el("p", "race-hero-why", heroWhy(kind, row, C)));
      card.append(item);
      shown += 1;
    }
    if (!shown) card.append(el("p", "hint muted", L("Героев не выбрали.", "No heroes picked.")));
    return card;
  }

  // ---------- факты гонки ----------
  function weatherText(weather) {
    if (!weather) return L("нет данных", "no data");
    if (weather.wet === true) return L("дождь, по отчётам", "rain, per race reports");
    if (weather.precip_mm != null && weather.precip_mm > 0) {
      return L("возможно дождь, по осадкам — не проверено", "possibly rain: precipitation, not verified");
    }
    if (weather.wet === false) return L("сухо", "dry");
    return L("нет данных", "no data");
  }

  function factsCard(race) {
    const card = el("section", "race-card race-facts-card");
    card.append(el("h3", null, L("Факты гонки", "Race facts")));
    const facts = race.facts || {};
    const list = el("div", "race-facts");
    const add = (label, value) => {
      if (value == null || value === "") return;
      const row = el("div", "race-fact");
      row.append(el("span", "race-fact-label", label), el("span", "race-fact-value", value));
      list.append(row);
    };
    add(L("Лидеров", "Leaders"), facts.leaders == null ? null : int(facts.leaders));
    add(L("Смен лидера на трассе", "Lead changes on track"),
      facts.lead_changes_track == null ? null : int(facts.lead_changes_track));
    add(L("Обгонов на трассе", "Overtakes on track"),
      facts.overtakes == null ? null : int(facts.overtakes));
    add(L("Кругов с борьбой в пределах секунды", "Laps with a fight within a second"),
      facts.close_share == null ? null : pct(facts.close_share));
    add(L("Кругов с борьбой за лидерство", "Laps with a lead fight"),
      facts.lead_fight_share == null ? null : pct(facts.lead_fight_share));
    add(L("Периодов нейтрализации", "Neutralisation periods"),
      facts.neutral_periods == null ? null : int(facts.neutral_periods));
    add(L("Доля кругов под нейтрализацией", "Share of laps under neutralisation"),
      facts.neutral_share == null ? null : pct(facts.neutral_share));
    const margin = facts.p2_lapped ? L("второй на круг позади", "the runner-up a lap down")
      : facts.gap12_s == null ? null : `${num(facts.gap12_s, 1)} ${L("с", "s")}`;
    add(L("Отрыв победителя", "Winner's margin"), margin);
    add(L("Машин на круге лидера", "Cars on the lead lap"),
      facts.lead_lap_cars == null ? null : int(facts.lead_lap_cars));
    add(L("Сходы по своей вине", "Retirements: own fault"),
      facts.retired_own == null ? null : int(facts.retired_own));
    add(L("Сходы из-за поломок", "Retirements: mechanical"),
      facts.retired_mech == null ? null : int(facts.retired_mech));
    add(L("Прочие сходы", "Other retirements"),
      facts.retired_other == null ? null : int(facts.retired_other));
    if (facts.disqualified) add(L("Дисквалификации", "Disqualifications"), int(facts.disqualified));
    add(L("Пит-стопов", "Pit stops"), facts.pit_stops == null ? null : int(facts.pit_stops));
    add(L("Погода", "Weather"), weatherText(race.weather));
    if (!list.childElementCount) list.append(el("p", "hint muted", L("Нет фактов гонки.", "No race facts.")));
    card.append(list);
    return card;
  }

  F1.race = Object.assign(F1.race || {}, {
    groupsBlock, resultsCard, heroWhy, heroesCard, weatherText, factsCard,
  });
})(window.F1 = window.F1 || {});
