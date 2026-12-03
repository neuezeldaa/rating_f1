/* Шапка разбора гонки: возврат к сезону, выбор сезона и этапа, медали и подиум с оценками. */
(function (F1) {
  "use strict";

  const {
    DATA, LOCALE, L, circuitName, el, gpName, int, meta, name, num, plural, sectionHref, teamColor, tint,
  } = F1.core;
  const { CATEGORY, backLink, cause, columns, medalChip, routes, teamName } = F1.race;

  // ---------- переходы ----------
  function seasonSelect(key) {
    const select = el("select", "select");
    select.setAttribute("aria-label", L("Сезон", "Season"));
    const keys = Object.keys(DATA.races || {}).sort((a, b) => Number(a) - Number(b));
    for (const season of keys) {
      const option = el("option", null, season);
      option.value = season;
      if (season === key) option.selected = true;
      select.append(option);
    }
    select.addEventListener("change", () => {
      const races = DATA.races[select.value] || [];
      if (races.length) routes.open(select.value, races[0][0]);
    });
    return select;
  }

  function roundSelect(key, round) {
    const select = el("select", "select");
    select.setAttribute("aria-label", L("Этап", "Round"));
    for (const [number] of (DATA.races || {})[key] || []) {
      const option = el("option", null, L(`${number}. ${gpName(key, number)}`, `R${number} · ${gpName(key, number)}`));
      option.value = String(number);
      if (Number(number) === Number(round)) option.selected = true;
      select.append(option);
    }
    select.addEventListener("change", () => routes.open(key, Number(select.value)));
    return select;
  }

  function stepButton(symbol, title, enabled, onClick) {
    const button = el("button", "step", symbol);
    button.type = "button";
    button.title = title;
    button.setAttribute("aria-label", title);
    button.disabled = !enabled;
    button.addEventListener("click", () => { if (enabled) onClick(); });
    return button;
  }

  function dateText(iso) {
    if (!iso) return null;
    return new Date(`${iso}T12:00:00`).toLocaleDateString(LOCALE,
      { day: "numeric", month: "long", year: "numeric" });
  }

  // race — запись из файла сезона или null, пока он грузится: мета и медали тогда не рисуются.
  function headerBlock(key, round, race) {
    const head = el("div", "race-head");
    const bar = el("div", "race-bar");
    const controls = el("div", "picker");
    const rounds = ((DATA.races || {})[key] || []).map(([number]) => number);
    const at = rounds.indexOf(Number(round));
    controls.append(seasonSelect(key),
      stepButton("←", L("Предыдущая гонка", "Previous race"), at > 0, () => routes.open(key, rounds[at - 1])),
      roundSelect(key, round),
      stepButton("→", L("Следующая гонка", "Next race"), at >= 0 && at < rounds.length - 1,
        () => routes.open(key, rounds[at + 1])));
    bar.append(backLink(key), controls);
    head.append(bar);

    const title = el("div", "race-title-row");
    const text = el("div", "page-head-text");
    const bits = [];
    const counts = (meta.season_races || {})[key];
    bits.push(counts && counts.scheduled ? L(`Этап ${round} из ${counts.scheduled}`, `Round ${round} of ${counts.scheduled}`)
      : L(`Этап ${round}`, `Round ${round}`));
    // В старых выгрузках трасса записана через «_» — приводим к виду F1DB («yas-marina»).
    if (race && race.circuit) bits.push(circuitName(String(race.circuit).replace(/_/g, "-")));
    const date = dateText(race && race.date);
    if (date) bits.push(date);
    if (race && race.facts && race.facts.laps != null) {
      bits.push(`${int(race.facts.laps)} ${plural(race.facts.laps, "круг", "круга", "кругов", "lap", "laps")}`);
    }
    text.append(el("span", "eyebrow", bits.join(" · ")), el("h1", "race-title", `${gpName(key, round)} ${key}`));
    title.append(text);
    if (race && race.medals && race.medals.length) {
      const row = el("div", "race-medals");
      for (const id of race.medals) {
        const chip = medalChip(id, "medal race-medal");
        if (chip) row.append(chip);
      }
      if (row.childElementCount) title.append(row);
    }
    head.append(title);
    return head;
  }

  // Три карточки подиума: место, пилот с командой и стартом, оценка за гонку при текущих весах.
  function podiumCards(key, data, race, scores) {
    const C = columns(data);
    const box = el("div", "race-podium");
    const medals = ["gold", "silver", "bronze"];
    race.rows.forEach((row, i) => {
      const place = row[C.finish];
      if (!(place >= 1 && place <= 3)) return;
      const id = data.drivers[row[C.driver]];
      const team = data.teams[row[C.team]];
      const color = teamColor(team);
      const card = el("a", "race-podium-card");
      card.href = sectionHref("driver", `#${key}/${id}`);
      card.style.background = tint(color, 0.1);
      card.style.setProperty("--team", color || "var(--tick)");
      const who = el("div", "race-podium-who");
      const grid = row[C.grid] >= 1 ? L(`со старта ${int(row[C.grid])}`, `from P${int(row[C.grid])}`) : L("из боксов", "from the pits");
      who.append(el("span", "race-podium-name", name(id)), el("span", "race-podium-sub", `${teamName(team)} · ${grid}`));
      const score = el("div", "race-podium-score");
      score.append(el("span", "race-podium-val", scores[i] == null ? "—" : num(scores[i], 0)),
        el("span", "race-podium-label", L("оценка", "race score")));
      card.append(el("span", `race-podium-pos ${medals[place - 1]}`, int(place)), who, score);
      box.append(card);
    });
    return box.childElementCount ? box : null;
  }

  // Причина схода: конкретная причина из данных, иначе категория.
  function dnfReason(row, C) {
    const category = CATEGORY[row[C.category]] || null;
    const fallback = category ? L(category[0], category[1]) : L("причина неизвестна", "reason unknown");
    return cause(row[C.detail], fallback);
  }

  F1.race = Object.assign(F1.race || {}, {
    seasonSelect, roundSelect, stepButton, dateText, headerBlock, podiumCards, dnfReason,
  });
})(window.F1 = window.F1 || {});
