/* История гонки: герои с объяснением и факты гонки. */
(function (F1) {
  "use strict";

  const { num, int, pct, signed, teamColor, L, el } = F1.core;
  const { family, placeText, columns } = F1.race;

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
    const card = el("section", "card race-heroes-card");
    card.append(el("h2", null, L("История гонки", "Story of the race")));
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
    const card = el("section", "card race-facts-card");
    card.append(el("h2", null, L("Факты гонки", "Race facts")));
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
    heroWhy, heroesCard, weatherText, factsCard,
  });
})(window.F1 = window.F1 || {});
