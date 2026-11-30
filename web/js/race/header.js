/* Шапка разбора гонки: выбор сезона и этапа, переходы между гонками, медали и
 * оценка стартов при текущих весах страницы. */
(function (F1) {
  "use strict";

  const { DATA, int, plural, gpName, circuitName, LOCALE, L, el } = F1.core;
  const { CATEGORY, cause, backLink, medalChip, routes } = F1.race;

  // ---------- шапка ----------
  function seasonSelect(key) {
    const select = el("select", "race-select");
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
    const select = el("select", "race-select race-round");
    select.setAttribute("aria-label", L("Этап", "Round"));
    for (const [number] of (DATA.races || {})[key] || []) {
      const option = el("option", null, `${number}. ${gpName(key, number)}`);
      option.value = String(number);
      if (Number(number) === Number(round)) option.selected = true;
      select.append(option);
    }
    select.addEventListener("change", () => routes.open(key, Number(select.value)));
    return select;
  }

  function stepButton(symbol, title, enabled, onClick) {
    const button = el("button", "race-step", symbol);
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
    head.append(backLink(key));

    const titleLine = el("div", "race-title-line");
    titleLine.append(el("h2", "race-title", `${gpName(key, round)} ${key}`));
    head.append(titleLine);

    const meta = [];
    const date = dateText(race && race.date);
    if (date) meta.push(date);
    // В старых выгрузках трасса записана через «_» — приводим к виду F1DB («yas-marina»).
    if (race && race.circuit) meta.push(circuitName(String(race.circuit).replace(/_/g, "-")));
    if (race && race.facts && race.facts.laps != null) {
      meta.push(`${int(race.facts.laps)} ${plural(race.facts.laps,
        "круг", "круга", "кругов", "lap", "laps")}`);
    }
    if (meta.length) head.append(el("p", "race-meta", meta.join(" · ")));

    const controls = el("div", "race-controls");
    const rounds = ((DATA.races || {})[key] || []).map(([number]) => number);
    const at = rounds.indexOf(Number(round));
    controls.append(seasonSelect(key));
    controls.append(stepButton("‹", L("Предыдущая гонка", "Previous race"), at > 0, () => routes.open(key, rounds[at - 1])));
    controls.append(roundSelect(key, round));
    controls.append(stepButton("›", L("Следующая гонка", "Next race"), at >= 0 && at < rounds.length - 1,
      () => routes.open(key, rounds[at + 1])));
    head.append(controls);

    if (race && race.medals && race.medals.length) {
      const row = el("div", "race-medals");
      for (const id of race.medals) {
        const chip = medalChip(id, "race-medal");
        if (chip) row.append(chip);
      }
      if (row.childElementCount) head.append(row);
    }
    return head;
  }

  // ---------- оценка за гонку при текущих весах ----------
  // T строки — взвешенное среднее z групп (null — группы без данных), затем 50 + 15·(T − μ)/σ
  // по всем стартам сезона, как балл группы в карточке пилота. Веса страницы — проценты,
  // для среднего важен только их масштаб, поэтому пересчёт в доли не нужен.
  function ratingsFor(data, weights) {
    const groups = data.groups.map((id, i) => [i, Math.max(0, Number(weights[id]) || 0)])
      .filter(([, weight]) => weight > 0);
    const tOf = (g) => {
      if (!g || !groups.length) return null;
      let sum = 0;
      let total = 0;
      for (const [i, weight] of groups) {
        const value = g[i];
        if (value == null || !Number.isFinite(value)) continue;
        sum += weight * value;
        total += weight;
      }
      return total > 0 ? sum / total : null;
    };
    const byRound = new Map();
    const all = [];
    for (const race of data.races) {
      const values = (race.g || []).map(tOf);
      byRound.set(Number(race.round), values);
      for (const value of values) if (value != null) all.push(value);
    }
    const n = all.length;
    const mean = n ? all.reduce((s, v) => s + v, 0) / n : 0;
    const sd = n ? Math.sqrt(all.reduce((s, v) => s + (v - mean) ** 2, 0) / n) : 0;
    return (race) => (byRound.get(Number(race.round)) || []).map((t) => {
      if (t == null) return null;
      return Math.max(0, Math.min(100, sd > 0 ? 50 + (15 * (t - mean)) / sd : 50));
    });
  }

  function columns(data) {
    const map = {};
    data.cols.forEach((name, i) => { map[name] = i; });
    return map;
  }

  // Причина схода: конкретная причина из данных, иначе категория.
  function dnfReason(row, C) {
    const category = CATEGORY[row[C.category]] || null;
    const fallback = category ? L(category[0], category[1]) : L("причина неизвестна", "reason unknown");
    return cause(row[C.detail], fallback);
  }

  F1.race = Object.assign(F1.race || {}, {
    seasonSelect, roundSelect, stepButton, dateText, headerBlock, ratingsFor, columns, dnfReason,
  });
})(window.F1 = window.F1 || {});
