/* Разбор гонки — отдельный вид страницы и плитки «Гонки сезона».
 *
 * Адрес вида: #race/2024/12 и #race/2024/12/max_verstappen (выделенный пилот). Маршрут, состояние
 * и общие функции — у app.js (window.F1App, передаётся в mount); этот файл только рисует.
 * Данные сезона грузятся по требованию: data/races/<сезон>.js задаёт window.F1_RACES[сезон]
 * (обычный скрипт, а не fetch: страница открывается и двойным кликом, с file://).
 * Указатель гонок всех сезонов (победитель, зрелищность, медали) — в data.js: DATA.races.
 * Оценка за гонку собирается здесь из оценок групп строки и текущих весов страницы — так же,
 * как рейтинг сезона (app.weightsFor); в данных лежит только её вариант при весах по умолчанию.
 * «Ход гонки» — места по кругам (ECharts, выделен выбранный пилот или герой), ожидание машины
 * (exp_pos) против старта и финиша, разложение изменения места по кругам и индекс зрелищности
 * с медалями; всё это тоже только из файла сезона. «Влияние гонки» — рейтинг сезона, личный
 * зачёт и Кубок, F1.5 и шансы на титул до и после этапа; всё считается из файла сезона и общих
 * данных страницы (app.seasonPath, app.F15). В конце — свёрнутый блок «Как считается»: что значит
 * каждая часть разбора и чем она проверена; цифры проверок и пороги берутся из meta.race_analysis,
 * веса групп — текущие веса страницы, руками в тексте ничего не вписано.
 */
(function () {
  "use strict";

  let app = null;
  // Загрузка файлов сезонов: идущие (сезон → ждущие колбэки) и неудавшиеся.
  const loading = new Map();
  const failed = new Set();
  // Графики ECharts этого вида: освобождаем при смене гонки и при закрытии вида.
  let charts = [];
  // График шансов на титул в открытой карточке (его пересобирает переключатель «пилоты / команды»).
  let oddsChart = null;
  // Поколение показа: ответ загрузки, начатой прошлым показом, не должен перерисовать новый вид.
  let token = 0;
  let openDriver = null;
  // Пересборка карточек «ход гонки» при смене выделенного пилота в таблице итогов.
  let progressSync = null;

  const $ = (id) => document.getElementById(id);
  const el = (tag, className, text) => app.el(tag, className, text);
  const L = (ru, en) => app.L(ru, en);

  // Медали гонки: короткая подпись на плашке и подсказка, за что медаль (правила — race_analysis).
  const MEDALS = {
    title: { short: ["Титул", "Title"], title: ["Решился титул", "The drivers' title was decided"] },
    cup: { short: ["Кубок", "Cup"], title: ["Решился Кубок", "The constructors' title was decided"] },
    spectacle: { short: ["Зрелище", "Spectacle"], title: ["Зрелищная", "A spectacular race"] },
    turning: { short: ["Перелом", "Turning point"], title: ["Перелом в чемпионате", "The title fight turned here"] },
    photo: { short: ["Фотофиниш", "Photo finish"], title: ["Финиш в пределах секунды", "A finish within a second"] },
    rain: { short: ["Дождь", "Rain"], title: ["Дождь", "Rain"] },
    charge: { short: ["Прорыв", "Charge"], title: ["Победа из глубины", "A win from deep on the grid"] },
    maiden: { short: ["Первая победа", "First win"], title: ["Первая победа", "A first career win"] },
  };

  // Категория схода по-английски (F1DB) — запасной вариант, если конкретной причины нет.
  const CATEGORY = {
    driver_error: ["своя ошибка", "driver error"],
    mechanical: ["поломка", "mechanical"],
    victim: ["не по своей вине", "not their fault"],
    unclear: ["неясно", "unclear"],
    disqualified: ["дисквалификация", "disqualified"],
    finished: ["финиш", "finished"],
  };

  // Отставание больше этого не рисуем: хвост пелотона растянул бы шкалу и спрятал борьбу впереди.
  const GAP_CLIP_S = 90;
  // Группы оценки за гонку — те же, что RACE_GROUPS в race_analysis: рейтинг сезона без «Гонщика дня».
  // Названия по-английски дублируют app.js: в данных meta.groups они только по-русски.
  const RACE_GROUPS = ["results", "above_car", "quali", "pace", "racecraft", "clean", "teammate"];
  const GROUP_LABEL = {
    results: ["Результаты", "Results"],
    above_car: ["Сверх уровня машины", "Above the car"],
    quali: ["Квалификация", "Qualifying"],
    pace: ["Темп в гонке", "Race pace"],
    racecraft: ["Борьба", "Racecraft"],
    clean: ["Аккуратность", "Clean driving"],
    teammate: ["Против напарника", "Vs teammate"],
  };
  // Признаки зрелищности — те же, что SPECTACLE_FEATURES в race_analysis, в том же порядке.
  const SPECTACLE_PARTS = [
    ["overtakes", ["Обгоны", "Overtakes"]],
    ["close_share", ["Борьба в пределах секунды", "Racing within a second"]],
    ["lead_fight_share", ["Борьба за лидерство", "Fighting for the lead"]],
    ["lead_changes_track", ["Смены лидера на трассе", "Lead changes on track"]],
    ["gap12_s", ["Отрыв на финише", "Winner's margin"]],
    ["shuffle", ["Перетасовка решётки", "Grid shuffle"]],
    ["events", ["События: нейтрализации и инциденты", "Events: neutralisations and incidents"]],
    ["wet", ["Дождь", "Rain"]],
  ];
  // Разложение места (race_analysis.position_waterfall), порядок столбцов waterfall.
  // Плюс — места отыграны, минус — потеряны.
  const WF_PARTS = [
    ["lap1", ["Первый круг", "First lap"], ["Отыграно или потеряно на старте и первом круге",
      "Places won or lost at the start and on lap 1"]],
    ["passes", ["Обгоны на трассе", "Passes on track"], ["Обгоны сделаны минус обгоны соперников",
      "Passes made minus passes conceded"]],
    ["own_pits", ["Свои пит-стопы", "Own pit stops"], ["Потери и отыгрыш, пока пилот был в боксах",
      "Places lost or won while in the pits"]],
    ["retirements", ["Сходы впереди", "Retirements ahead"], ["Кто-то из ехавших впереди сошёл",
      "Cars ahead retired"]],
    ["other", ["Прочее", "Other"], ["Чужие пит-стопы и нейтрализации", "Others' pit stops and neutralisations"]],
    ["penalties", ["Штрафы после финиша", "Post-race penalties"], ["Перевод позиции после финиша",
      "Places moved after the finish"]],
  ];

  const family = (id) => (app.drivers[id] && app.drivers[id].family) || app.name(id);
  const cause = (detail, fallback) => app.cause(detail, fallback);
  const placeText = (pos) => (pos == null ? L("сход", "retired") : L(`${app.int(pos)}-е место`, app.ord(pos)));
  // Очки бывают половинными (общие машины, половинный зачёт) — целые выводим без дробной части.
  const pointsText = (value) => (Number.isInteger(value) ? app.int(value) : app.num(value, 1));
  // Прибавка за этап: знак, а дробная часть — только у половинных очков.
  const pointsSigned = (value) => {
    if (value == null || !Number.isFinite(value)) return "—";
    if (value === 0) return "0";
    return (value > 0 ? "+" : app.MINUS) + pointsText(Math.abs(value));
  };
  const finite = (value) => value != null && Number.isFinite(value);
  const teamName = (team) => (app.F15 && app.F15.names && app.F15.names[team]) || team;

  function releaseCharts() {
    for (const chart of charts) chart.dispose();
    charts = [];
    oddsChart = null;
  }

  function dropChart(chart) {
    if (!chart) return;
    const at = charts.indexOf(chart);
    if (at >= 0) charts.splice(at, 1);
    chart.dispose();
    if (chart === oddsChart) oddsChart = null;
  }

  // Цвета линий «шансов»: команды — своим цветом (как метка у имени), остальные — из серии.
  // Дефисы и подчёркивания в идентификаторах команд считаются одним и тем же (app.teamColor).
  function seriesPalette() {
    const style = getComputedStyle(document.documentElement);
    return ["--series-1", "--series-2", "--series-3", "--series-4", "--series-5", "--series-6",
      "--series-7", "--series-8"].map((name) => style.getPropertyValue(name).trim()).filter(Boolean);
  }

  // Метка с цветом команды перед именем — как в таблице итогов.
  function nameWithStripe(text, team, className) {
    const box = el("div", `race-drv${className ? ` ${className}` : ""}`);
    const stripe = el("span", "stripe");
    const color = app.teamColor(team);
    if (color) stripe.style.background = color;
    box.append(stripe, el("span", "race-name", text));
    return box;
  }

  // Ссылка «← Сезон <год>»: возвращает к рейтингу сезона через app.closeRace.
  function backLink(key) {
    const link = el("a", "race-back", L(`← Сезон ${key}`, `← Season ${key}`));
    link.href = `#${key}`;
    link.addEventListener("click", (event) => {
      event.preventDefault();
      app.closeRace();
    });
    return link;
  }

  function medalChip(id, className) {
    const def = MEDALS[id];
    if (!def) return null;
    const chip = el("span", className, L(def.short[0], def.short[1]));
    chip.title = L(def.title[0], def.title[1]);
    return chip;
  }

  // ---------- загрузка файла сезона ----------
  function loadSeason(key, done) {
    if (window.F1_RACES && window.F1_RACES[key]) {
      done(true);
      return;
    }
    if (failed.has(key)) {
      done(false);
      return;
    }
    if (loading.has(key)) {
      loading.get(key).push(done);
      return;
    }
    loading.set(key, [done]);
    const version = (app.meta && app.meta.generated_at) || "";
    const script = document.createElement("script");
    // ?v= — тот же номер, что у data.js: после пересчёта браузер не возьмёт старый файл из кэша.
    script.src = `data/races/${encodeURIComponent(key)}.js${version ? `?v=${encodeURIComponent(version)}` : ""}`;
    const finish = (ok) => {
      const callbacks = loading.get(key) || [];
      loading.delete(key);
      if (!ok || !(window.F1_RACES && window.F1_RACES[key])) failed.add(key);
      for (const callback of callbacks) callback(ok && Boolean(window.F1_RACES && window.F1_RACES[key]));
    };
    script.addEventListener("load", () => finish(true));
    script.addEventListener("error", () => finish(false));
    document.head.append(script);
  }

  // ---------- шапка ----------
  function seasonSelect(key) {
    const select = el("select", "race-select");
    select.setAttribute("aria-label", L("Сезон", "Season"));
    const keys = Object.keys(app.DATA.races || {}).sort((a, b) => Number(a) - Number(b));
    for (const season of keys) {
      const option = el("option", null, season);
      option.value = season;
      if (season === key) option.selected = true;
      select.append(option);
    }
    select.addEventListener("change", () => {
      const races = app.DATA.races[select.value] || [];
      if (races.length) app.openRace(select.value, races[0][0]);
    });
    return select;
  }

  function roundSelect(key, round) {
    const select = el("select", "race-select race-round");
    select.setAttribute("aria-label", L("Этап", "Round"));
    for (const [number] of (app.DATA.races || {})[key] || []) {
      const option = el("option", null, `${number}. ${app.gpName(key, number)}`);
      option.value = String(number);
      if (Number(number) === Number(round)) option.selected = true;
      select.append(option);
    }
    select.addEventListener("change", () => app.openRace(key, Number(select.value)));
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
    return new Date(`${iso}T12:00:00`).toLocaleDateString(app.LOCALE,
      { day: "numeric", month: "long", year: "numeric" });
  }

  // race — запись из файла сезона или null, пока он грузится: мета и медали тогда не рисуются.
  function headerBlock(key, round, race) {
    const head = el("div", "race-head");
    head.append(backLink(key));

    const titleLine = el("div", "race-title-line");
    titleLine.append(el("h2", "race-title", `${app.gpName(key, round)} ${key}`));
    head.append(titleLine);

    const meta = [];
    const date = dateText(race && race.date);
    if (date) meta.push(date);
    // В старых выгрузках трасса записана через «_» — приводим к виду F1DB («yas-marina»).
    if (race && race.circuit) meta.push(app.circuitName(String(race.circuit).replace(/_/g, "-")));
    if (race && race.facts && race.facts.laps != null) {
      meta.push(`${app.int(race.facts.laps)} ${app.plural(race.facts.laps,
        "круг", "круга", "кругов", "lap", "laps")}`);
    }
    if (meta.length) head.append(el("p", "race-meta", meta.join(" · ")));

    const controls = el("div", "race-controls");
    const rounds = ((app.DATA.races || {})[key] || []).map(([number]) => number);
    const at = rounds.indexOf(Number(round));
    controls.append(seasonSelect(key));
    controls.append(stepButton("‹", L("Предыдущая гонка", "Previous race"), at > 0, () => app.openRace(key, rounds[at - 1])));
    controls.append(roundSelect(key, round));
    controls.append(stepButton("›", L("Следующая гонка", "Next race"), at >= 0 && at < rounds.length - 1,
      () => app.openRace(key, rounds[at + 1])));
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

  // ---------- итоги гонки ----------
  // Расшифровка строки по группам — те же полосы, что в карточке пилота: 50 + 15·g.
  function groupsBlock(data, g) {
    const box = el("div", "race-groups");
    box.append(app.monoHead(L("По группам", "By group"), L("к среднему (50)", "vs average (50)")));
    const weights = app.weightsFor(false);
    const groupsMeta = app.meta.groups || [];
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
      track.setAttribute("aria-label", `${meta.name}: ${app.int(score)}`);
      const fill = el("div", `gfill ${d >= 0 ? "pos" : "neg"}`);
      fill.style.left = `${d >= 0 ? 50 : 50 + d}%`;
      fill.style.width = `${Math.abs(d)}%`;
      track.append(fill);
      row.append(el("span", "gname", meta.name), track, el("span", "gval", app.int(score)));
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
        openDriver = null;
        app.state.race.driver = null;
        app.writeHash();
        if (progressSync) progressSync();
        return;
      }
      closeAll();
      current = id;
      openDriver = id;
      openBreakdown(node);
      app.state.race.driver = id;
      app.writeHash();
      if (progressSync) progressSync();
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
        place == null ? L("сход", "DNF") : app.int(place)));
      if (place == null) placeCell.title = dnfReason(row, C);

      const driverCell = el("td");
      const driverBox = el("div", "race-drv");
      const stripe = el("span", "stripe");
      const color = app.teamColor(team);
      if (color) stripe.style.background = color;
      driverBox.append(stripe, el("span", "race-name", app.name(id)));
      if (row[C.partial]) driverBox.append(el("span", "badge", L("по части гонки", "part race")));
      driverCell.append(driverBox);
      if (place == null) driverCell.append(el("span", "race-why", dnfReason(row, C)));

      const gridCell = el("td", "num", row[C.grid] == null ? "—" : app.int(row[C.grid]));

      const scoreCell = el("td", "race-score-cell");
      if (score == null) {
        scoreCell.textContent = "—";
      } else {
        const top = el("div", "race-score-top");
        top.append(el("span", "race-val", app.num(score, 1)),
          el("span", "race-score-sub", L("из 100", "of 100")));
        scoreCell.append(top, app.meter(score, L(`Оценка ${app.name(id)}: ${app.int(score)} из 100`,
          `Rating for ${app.name(id)}: ${app.int(score)} of 100`)));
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

    if (openDriver && nodes.has(openDriver)) {
      current = openDriver;
      openBreakdown(nodes.get(openDriver));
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
      return L(`Лучше всех провёл гонку относительно машины (${app.signed(nocar, 2)}): ${place}.`,
        `The strongest drive relative to the car (${app.signed(nocar, 2)}): ${place}.`);
    }
    if (kind === "disappointment") {
      const gap = above == null ? "" : L(`Очков сверх ожиданий машины: ${app.signed(above, 1)}. `,
        `Points above the car's expectation: ${app.signed(above, 1)}. `);
      const duel = row[C.mate_finish] === 0 ? L("Проиграл напарнику.", "Lost to the teammate.")
        : L("Дуэли с напарником не было.", "No duel with the teammate.");
      return gap + duel;
    }
    if (kind === "underrated") {
      if (nocar == null) return L(`В тройке лучших относительно машины, но ${place}.`,
        `In the top three relative to the car, but ${place}.`);
      return L(`В тройке лучших относительно машины (${app.signed(nocar, 2)}), но ${place}.`,
        `In the top three relative to the car (${app.signed(nocar, 2)}), but ${place}.`);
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
      const color = app.teamColor(team);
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
    add(L("Лидеров", "Leaders"), facts.leaders == null ? null : app.int(facts.leaders));
    add(L("Смен лидера на трассе", "Lead changes on track"),
      facts.lead_changes_track == null ? null : app.int(facts.lead_changes_track));
    add(L("Обгонов на трассе", "Overtakes on track"),
      facts.overtakes == null ? null : app.int(facts.overtakes));
    add(L("Кругов с борьбой в пределах секунды", "Laps with a fight within a second"),
      facts.close_share == null ? null : app.pct(facts.close_share));
    add(L("Кругов с борьбой за лидерство", "Laps with a lead fight"),
      facts.lead_fight_share == null ? null : app.pct(facts.lead_fight_share));
    add(L("Периодов нейтрализации", "Neutralisation periods"),
      facts.neutral_periods == null ? null : app.int(facts.neutral_periods));
    add(L("Доля кругов под нейтрализацией", "Share of laps under neutralisation"),
      facts.neutral_share == null ? null : app.pct(facts.neutral_share));
    const margin = facts.p2_lapped ? L("второй на круг позади", "the runner-up a lap down")
      : facts.gap12_s == null ? null : `${app.num(facts.gap12_s, 1)} ${L("с", "s")}`;
    add(L("Отрыв победителя", "Winner's margin"), margin);
    add(L("Машин на круге лидера", "Cars on the lead lap"),
      facts.lead_lap_cars == null ? null : app.int(facts.lead_lap_cars));
    add(L("Сходы по своей вине", "Retirements: own fault"),
      facts.retired_own == null ? null : app.int(facts.retired_own));
    add(L("Сходы из-за поломок", "Retirements: mechanical"),
      facts.retired_mech == null ? null : app.int(facts.retired_mech));
    add(L("Прочие сходы", "Other retirements"),
      facts.retired_other == null ? null : app.int(facts.retired_other));
    if (facts.disqualified) add(L("Дисквалификации", "Disqualifications"), app.int(facts.disqualified));
    add(L("Пит-стопов", "Pit stops"), facts.pit_stops == null ? null : app.int(facts.pit_stops));
    add(L("Погода", "Weather"), weatherText(race.weather));
    if (!list.childElementCount) list.append(el("p", "hint muted", L("Нет фактов гонки.", "No race facts.")));
    card.append(list);
    return card;
  }

  // ---------- ход гонки: места по кругам, ожидание и факт, разложение места, зрелищность ----------
  function heroDriver(data, race) {
    const index = race.heroes && race.heroes.hero;
    return index == null ? null : data.drivers[index] || null;
  }

  // Кого выделять: выбранного в таблице итогов пилота, а без выбора — героя гонки.
  function selectedDriver(data, race) {
    const C = columns(data);
    if (openDriver && race.rows.some((row) => data.drivers[row[C.driver]] === openDriver)) return openDriver;
    return heroDriver(data, race);
  }

  // Знак и значение разложения: целые — без дробной части, половинные — с одной.
  function deltaText(value) {
    if (!finite(value)) return "—";
    if (Math.abs(value) < 0.05) return "0";
    return app.signed(value, Number.isInteger(value) ? 0 : 1);
  }

  function drawLapChart(node, data, race, mode, hiId) {
    const C = columns(data);
    const c = app.palette();
    const palette = seriesPalette();
    const pos = (race.laps && race.laps.pos) || [];
    const gap = (race.laps && race.laps.gap) || [];
    const pits = (race.laps && race.laps.pit) || [];
    const lapsCount = Math.max((race.facts && race.facts.laps) || 0,
      ...pos.map((list) => list.length), ...gap.map((list) => list.length));
    const laps = Array.from({ length: lapsCount }, (_, i) => i + 1);

    const series = [];
    let hiValues = null;
    race.rows.forEach((row, i) => {
      const id = data.drivers[row[C.driver]];
      if (!id) return;
      const raw = mode === "pos" ? pos[i] : gap[i];
      if (!raw || !raw.some(finite)) return;
      const color = app.teamColor(data.teams[row[C.team]]) || palette[i % palette.length] || c.s1;
      const values = Array.from({ length: lapsCount }, (_, k) => {
        const value = raw[k];
        if (!finite(value)) return null;
        if (mode === "gap" && value > GAP_CLIP_S) return null;
        return mode === "gap" ? Math.round(10 * value) / 10 : value;
      });
      if (id === hiId) hiValues = values;
      const highlighted = id === hiId;
      series.push({
        id, name: family(id), type: "line", color, data: values,
        showSymbol: false,
        lineStyle: {
          width: highlighted ? 3 : hiId ? 1 : 1.5,
          opacity: highlighted ? 1 : hiId ? 0.3 : 0.75, cap: "round",
        },
        itemStyle: { color },
        z: highlighted ? 10 : 2,
        emphasis: { disabled: true },
      });
    });

    const hiIndex = hiId ? race.rows.findIndex((row) => data.drivers[row[C.driver]] === hiId) : -1;
    if (hiValues && hiIndex >= 0 && (pits[hiIndex] || []).length) {
      const points = [];
      for (const lap of pits[hiIndex]) {
        const value = hiValues[lap - 1];
        if (finite(value)) points.push([lap - 1, value]);
      }
      if (points.length) {
        series.push({
          id: "pits", name: L("Пит-стоп", "Pit stop"), type: "scatter", data: points,
          symbol: "diamond", symbolSize: 8, z: 20,
          itemStyle: { color: c.text1, borderColor: c.surface, borderWidth: 1 },
          emphasis: { disabled: true },
        });
      }
    }

    const maxPlace = Math.max(2, ...pos.flat().filter(finite));
    const chart = window.echarts.init(node, null, { renderer: "svg" });
    charts.push(chart);
    const tooltipRows = (params) => params
      .filter((param) => param.seriesId !== "pits" && param.value != null && param.value !== "-")
      .filter((param) => finite(Number(param.value)))
      .sort((a, b) => Number(a.value) - Number(b.value))
      .map((param) => {
        const value = Number(param.value);
        const text = mode === "pos" ? L(`${value}-е`, app.ord(value)) : `${app.num(value, 1)} ${L("с", "s")}`;
        const bold = param.seriesId === hiId ? "font-weight:600;" : "";
        return `<div style="${bold}"><span style="color:${param.color}">●</span> ` +
          `${esc(family(param.seriesId))}: <b>${text}</b></div>`;
      });
    chart.setOption({
      animation: false,
      textStyle: { fontFamily: app.FONT },
      grid: { left: 4, right: 16, top: 10, bottom: 4, containLabel: true },
      tooltip: {
        trigger: "axis", confine: true, backgroundColor: c.surface, borderColor: c.border,
        textStyle: { color: c.text1, fontSize: 12 },
        axisPointer: { type: "line", lineStyle: { color: c.axis, width: 1 } },
        formatter: (params) => {
          const i = params[0].dataIndex;
          const rows = tooltipRows(params);
          const pit = params.some((param) => param.seriesId === "pits");
          return `<div style="margin-bottom:4px">${L(`Круг ${i + 1}`, `Lap ${i + 1}`)}</div>` + rows.join("") +
            (pit ? `<div style="color:${c.muted}">◆ ${L("пит-стоп", "pit stop")}</div>` : "");
        },
      },
      // По горизонтали — номер круга (названия не нужны), по вертикали — место или секунды.
      xAxis: {
        type: "category", data: laps, boundaryGap: false,
        axisLine: { lineStyle: { color: c.axis } }, axisTick: { show: false },
        axisLabel: { color: c.muted, hideOverlap: true },
      },
      yAxis: mode === "pos" ? {
        type: "value", inverse: true, min: 1, max: maxPlace, minInterval: 1,
        axisLabel: { color: c.muted, formatter: "{value}" },
        splitLine: { lineStyle: { color: c.grid, width: 1 } },
      } : {
        type: "value", min: 0, max: GAP_CLIP_S, interval: 15,
        axisLabel: { color: c.muted, formatter: (value) => `${value} ${L("с", "s")}` },
        splitLine: { lineStyle: { color: c.grid, width: 1 } },
      },
      series,
    });
    node.setAttribute("role", "img");
    const hiText = hiId ? L(` Выделен ${app.name(hiId)}.`, ` Highlighted: ${app.name(hiId)}.`) : "";
    node.setAttribute("aria-label", L(
      `График ${mode === "pos" ? "мест" : "отставания от лидера"} по кругам.${hiText}`,
      `Chart of ${mode === "pos" ? "positions" : "gaps to the leader"} by lap.${hiText}`));
    return chart;
  }

  function lapsCard(data, race) {
    const card = el("section", "race-card race-laps");
    const head = el("div", "sec-head");
    head.append(el("h3", null, L("Как менялись позиции", "Positions by lap")));
    card.append(head);
    const pos = (race.laps && race.laps.pos) || [];
    const gap = (race.laps && race.laps.gap) || [];
    if (!pos.some((list) => list.some(finite)) && !gap.some((list) => list.some(finite))) {
      card.append(el("p", "hint muted", L("Данных по кругам для этой гонки нет.",
        "There is no lap-by-lap data for this race.")));
      return card;
    }
    if (!window.echarts) {
      card.append(el("p", "hint muted", L("График не загрузился (нет доступа к ECharts).",
        "The chart did not load (no access to ECharts).")));
      return card;
    }

    const tabs = el("div", "seg race-laps-tabs");
    tabs.setAttribute("role", "group");
    tabs.setAttribute("aria-label", L("Места или отставание от лидера", "Positions or gap to the leader"));
    const chartBox = el("div", "race-chart race-laps-chart");
    const hint = el("p", "hint race-laps-note");
    card.append(tabs, chartBox, hint);

    let mode = "pos";
    let chart = null;
    const render = () => {
      const selected = selectedDriver(data, race);
      hint.textContent = (mode === "pos"
        ? L("Место в конце каждого круга, первое место — сверху.",
          "Position at the end of each lap; first place is at the top.")
        : L(`Отставание от лидера в секундах; больше ${GAP_CLIP_S} с не показано.`,
          `Gap to the leader in seconds; gaps over ${GAP_CLIP_S} s are not shown.`)) +
        (selected ? " " + L(`Толще — ${app.name(selected)}; ромбы — его пит-стопы.`,
          `Thicker: ${app.name(selected)}; diamonds mark their pit stops.`) : "");
      if (chart) {
        dropChart(chart);
        chart = null;
      }
      chartBox.replaceChildren();
      chart = drawLapChart(chartBox, data, race, mode, selected);
    };

    const buttons = [["pos", L("Места", "Positions")], ["gap", L("Отставание от лидера", "Gap to leader")]]
      .map(([value, text]) => {
        const button = el("button", null, text);
        button.type = "button";
        button.dataset.mode = value;
        button.addEventListener("click", () => {
          if (mode === value) return;
          mode = value;
          syncTabs();
          render();
        });
        return button;
      });
    const syncTabs = () => {
      for (const button of buttons) button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
    };
    syncTabs();
    tabs.append(...buttons);
    // Графику нужен настоящий размер: карточка сначала встаёт в вид, потом рисуем.
    card.init = render;
    card.sync = render;
    return card;
  }

  // Ожидание машины (exp_pos) — среднее место финиша машин того же уровня в соседних сезонах.
  function expectedCard(data, race) {
    const C = columns(data);
    const card = el("section", "race-card race-ev");
    card.append(el("h3", null, L("Ожидание и факт", "Expectation and result")));
    card.append(el("p", "hint", L(
      "Старт, ожидание и финиш на одной оси мест. Ожидание — среднее место машин того же уровня " +
      "(по отрыву от лучшей машины) в соседних сезонах: ориентир по технике, а не прогноз для пилота. " +
      "Сортировка — по финишу, сходы — внизу.",
      "Grid, expectation and finish on one position axis. The expectation is the average finishing place " +
      "of cars of the same level (by gap to the best car) in neighbouring seasons: a car benchmark, not a " +
      "forecast for the driver. Sorted by finish, retirements at the bottom.")));
    if (!race.rows.length) {
      card.append(el("p", "hint muted", L("Пилоты в данных не найдены.", "No drivers in the data.")));
      return card;
    }

    let maxPos = race.rows.length;
    for (const row of race.rows) {
      for (const value of [row[C.grid], row[C.finish], row[C.exp_pos]]) {
        if (finite(value) && value > maxPos) maxPos = Math.ceil(value);
      }
    }
    maxPos = Math.max(2, maxPos);
    const percent = (pos) => ((Math.max(1, Math.min(maxPos, pos)) - 1) / (maxPos - 1)) * 100;

    const keyItem = (cls, text) => {
      const item = el("span", "race-ev-key-item");
      item.append(el("span", `race-ev-dot ${cls}`), el("span", null, text));
      return item;
    };
    const legend = el("div", "race-ev-key");
    legend.append(
      keyItem("start", L("старт", "grid")),
      keyItem("exp", L("ожидание", "expectation")),
      keyItem("finish", L("финиш", "finish")),
      keyItem("dnf", L("сход", "DNF")));
    card.append(legend);

    const scroll = el("div", "race-ev-scroll");
    const table = el("div", "race-ev-table");
    const head = el("div", "race-ev-head");
    const scale = el("div", "race-ev-head-scale");
    scale.append(el("span", null, L("1-е", "1st")), el("span", null, L(`${maxPos}-е`, `${maxPos}th`)));
    head.append(el("span", null, ""), scale);
    table.append(head);

    const order = race.rows.map((_, i) => i).sort((a, b) => {
      const fa = race.rows[a][C.finish];
      const fb = race.rows[b][C.finish];
      if (fa == null && fb == null) return a - b;
      if (fa == null) return 1;
      if (fb == null) return -1;
      return fa - fb;
    });

    const rowNodes = [];
    for (const index of order) {
      const row = race.rows[index];
      const id = data.drivers[row[C.driver]];
      if (!id) continue;
      const team = data.teams[row[C.team]];
      const grid = row[C.grid] > 0 ? row[C.grid] : null;
      const expected = row[C.exp_pos];
      const finish = row[C.finish];
      const node = el("div", "race-ev-row");
      node.dataset.driver = id;
      node.append(nameWithStripe(app.name(id), team, "race-ev-name"));

      const track = el("div", "race-ev-track");
      const addMark = (cls, value, title) => {
        if (!finite(value)) return;
        const mark = el("span", `race-ev-mark ${cls}`);
        mark.style.left = `${percent(value)}%`;
        mark.title = title;
        track.append(mark);
      };
      // Движение «старт → финиш» — тонкая линия между отметками; у сошедших её нет.
      if (finite(grid) && finite(finish)) {
        const from = Math.min(percent(grid), percent(finish));
        const to = Math.max(percent(grid), percent(finish));
        const move = el("span", "race-ev-move");
        move.style.left = `${from}%`;
        move.style.width = `${to - from}%`;
        track.append(move);
      }
      addMark("start", grid, L(`Старт: ${placeText(grid)}`, `Grid: ${placeText(grid)}`));
      addMark("exp", expected, finite(expected)
        ? L(`Ожидание: ${app.num(expected, 1)}`, `Expected: ${app.num(expected, 1)}`) : "");
      if (finite(finish)) {
        addMark("finish", finish, L(`Финиш: ${placeText(finish)}`, `Finish: ${placeText(finish)}`));
      } else {
        // Сход: крестик там, где пилот был в последний раз на трассе.
        const laps = race.laps && race.laps.pos ? race.laps.pos[index] : null;
        let last = null;
        if (laps) for (let k = laps.length - 1; k >= 0; k -= 1) {
          if (finite(laps[k])) { last = laps[k]; break; }
        }
        addMark("dnf", last, last == null
          ? L("Сход", "Retired")
          : L(`Сход; последнее место на трассе — ${placeText(last)}`,
            `Retired; last position on track: ${placeText(last)}`));
      }
      node.append(track);

      const bits = [];
      if (finite(grid)) bits.push(L(`Старт ${placeText(grid)}`, `Grid ${placeText(grid)}`));
      if (finite(expected)) bits.push(L(`ожидание ${app.num(expected, 1)}`, `expected ${app.num(expected, 1)}`));
      if (finite(finish)) bits.push(L(`финиш ${placeText(finish)}`, `finish ${placeText(finish)}`));
      else bits.push(L("сход", "DNF"));
      node.title = bits.join(" · ");
      rowNodes.push(node);
      table.append(node);
    }
    scroll.append(table);
    card.append(scroll);

    card.sync = () => {
      const selected = selectedDriver(data, race);
      for (const node of rowNodes) node.classList.toggle("selected", node.dataset.driver === selected);
    };
    card.sync();
    return card;
  }

  function waterfallCard(data, race) {
    const C = columns(data);
    const card = el("section", "race-card race-wf-card");
    card.append(el("h3", null, L("Из чего сложилось место", "Where the places came from")));
    const body = el("div", "race-wf-body");
    card.append(body);

    const rebuild = () => {
      body.replaceChildren();
      const selected = selectedDriver(data, race);
      const index = selected
        ? race.rows.findIndex((row) => data.drivers[row[C.driver]] === selected) : -1;
      if (index < 0) {
        body.append(el("p", "hint muted", L("Выделите пилота в таблице итогов гонки — покажем, из чего сложилось его место.",
          "Pick a driver in the race results to see where their places came from.")));
        return;
      }
      const row = race.rows[index];
      const wf = (race.waterfall || [])[index];
      const head = el("div", "race-wf-head");
      head.append(nameWithStripe(app.name(selected), data.teams[row[C.team]]));
      body.append(head);

      if (!wf || !wf.some(finite)) {
        body.append(el("p", "hint muted", L("Разложения изменения места для этого пилота нет.",
          "There is no place breakdown for this driver.")));
      } else {
        body.append(el("p", "hint", L("Плюс — отыгранные места, минус — потерянные; сумма — изменение места за гонку.",
          "Plus means places gained, minus places lost; the sum is the place change over the race.")));
        const scale = Math.max(1, ...wf.map((value) => (finite(value) ? Math.abs(value) : 0)));
        const lines = el("div", "race-wf-rows");
        WF_PARTS.forEach(([, label, about], i) => {
          const value = wf[i];
          const line = el("div", "race-wf-row");
          const name = el("span", "race-wf-name", L(label[0], label[1]));
          name.title = L(about[0], about[1]);
          const track = el("div", "race-wf-track");
          if (finite(value) && Math.abs(value) >= 0.05) {
            const width = (Math.abs(value) / scale) * 50;
            const bar = el("span", `race-wf-bar ${value > 0 ? "pos" : "neg"}`);
            bar.style.left = value > 0 ? "50%" : `${50 - width}%`;
            bar.style.width = `${width}%`;
            track.append(bar);
          }
          line.append(name, track,
            el("span", `race-wf-val${value > 0 ? " up" : value < 0 ? " down" : ""}`, deltaText(value)));
          lines.append(line);
        });
        body.append(lines);

        const grid = row[C.grid];
        const finish = row[C.finish];
        const start = finite(grid) && grid >= 1
          ? L(`Старт ${placeText(grid)}`, `Grid ${placeText(grid)}`)
          : L("Старт из боксов", "Started from the pit lane");
        let total;
        if (finite(finish) && finite(grid) && grid >= 1) {
          total = L(`${start} → финиш ${placeText(finish)} (${app.signed(grid - finish, 0)}).`,
            `${start} → finish ${placeText(finish)} (${app.signed(grid - finish, 0)}).`);
        } else if (finite(finish)) {
          total = L(`${start} → финиш ${placeText(finish)}.`,
            `${start} → finish ${placeText(finish)}.`);
        } else {
          const sum = wf.slice(0, 5).reduce((acc, value) => acc + (finite(value) ? value : 0), 0);
          const last = finite(grid) ? grid - sum : null;
          total = last == null
            ? L(`${start} → сход.`, `${start} → DNF.`)
            : L(`${start} → сход; на последнем круге — ${placeText(last)}.`,
              `${start} → DNF; last lap in ${placeText(last)}.`);
        }
        body.append(el("p", "race-wf-total", total));
      }

      body.append(app.monoHead(L("Все пилоты", "All drivers"), L("компоненты разложения", "the breakdown components")));
      const wrap = el("div", "race-table-wrap");
      const table = el("table", "race-table race-wf-table");
      const thead = el("thead");
      const headRow = el("tr");
      headRow.append(el("th", null, L("Пилот", "Driver")),
        el("th", "num", L("Старт", "Grid")));
      const short = [
        [L("Круг 1", "Lap 1"), WF_PARTS[0][2]],
        [L("Обгоны", "Passes"), WF_PARTS[1][2]],
        [L("Свои питы", "Own pits"), WF_PARTS[2][2]],
        [L("Сходы", "S/h"), WF_PARTS[3][2]],
        [L("Прочее", "Other"), WF_PARTS[4][2]],
        [L("Штрафы", "Pen."), WF_PARTS[5][2]],
      ];
      for (const [text, about] of short) {
        const th = el("th", "num", text);
        th.title = L(about[0], about[1]);
        headRow.append(th);
      }
      headRow.append(el("th", "num", L("Финиш", "Finish")));
      thead.append(headRow);
      table.append(thead);

      const tbody = el("tbody");
      const cell = (value) => {
        const td = el("td", "num");
        if (!finite(value)) {
          td.textContent = "—";
        } else {
          td.textContent = deltaText(value);
          if (value > 0.05) td.classList.add("up");
          else if (value < -0.05) td.classList.add("down");
        }
        return td;
      };
      race.rows.forEach((gridRow, i) => {
        const id = data.drivers[gridRow[C.driver]];
        if (!id) return;
        const tr = el("tr");
        if (id === selected) tr.classList.add("selected");
        const nameCell = el("td");
        nameCell.append(nameWithStripe(app.name(id), data.teams[gridRow[C.team]], "race-wf-name"));
        const grid = gridRow[C.grid];
        tr.append(nameCell,
          el("td", "num", finite(grid) && grid >= 1 ? app.int(grid) : L("боксы", "pits")));
        const values = (race.waterfall || [])[i] || [];
        for (let k = 0; k < 6; k += 1) tr.append(cell(values[k]));
        const finish = gridRow[C.finish];
        const finishCell = el("td", "num");
        if (finite(finish)) finishCell.textContent = app.int(finish);
        else {
          finishCell.textContent = L("сход", "DNF");
          finishCell.classList.add("dnf");
        }
        tr.append(finishCell);
        tbody.append(tr);
      });
      table.append(tbody);
      wrap.append(table);
      body.append(wrap);
      body.append(el("p", "hint muted", L("У сошедших разложение доведено до последнего круга на трассе.",
        "For retirements the breakdown runs to the last lap on track.")));
    };

    card.sync = rebuild;
    rebuild();
    return card;
  }

  // Правило медали — пороги из meta.race_analysis.medals, чтобы текст не расходился с расчётом.
  function medalRule(id) {
    const medals = (app.meta.race_analysis && app.meta.race_analysis.medals) || {};
    const share = (threshold) => (finite(threshold) ? app.pct(1 - threshold) : null);
    switch (id) {
      case "title": return L("в гонке решился титул пилотов", "the drivers' title was decided here");
      case "cup": return L("в гонке решился Кубок конструкторов", "the constructors' title was decided here");
      case "spectacle": {
        const top = share(medals.spectacle_pct);
        return top
          ? L(`индекс зрелищности в верхних ${top} гонок соседних сезонов`,
            `spectacle index in the top ${top} of races in the era`)
          : L("очень насыщенная гонка по меркам эпохи", "a very eventful race for its era");
      }
      case "turning": {
        const top = share(medals.turning_pct);
        return top
          ? L(`этап в верхних ${top} гонок эпохи по значимости для титула`,
            `a top-${top} round of the era by title significance`)
          : L("этап сильно перераспределил шансы на титул", "the round moved the title chances a lot");
      }
      case "photo": return finite(medals.photo_gap_s)
        ? L(`отрыв второго от победителя меньше ${app.num(medals.photo_gap_s, 1)} с`,
          `the runner-up within ${app.num(medals.photo_gap_s, 1)} s of the winner`)
        : L("финиш в пределах секунды", "a finish within a second");
      case "rain": return L("дождь по отчётам о гонке", "rain per race reports");
      case "charge": return finite(medals.charge_grid)
        ? L(`победа со старта не выше ${medals.charge_grid}-го места`,
          `a win from no higher than ${app.ord(medals.charge_grid)} on the grid`)
        : L("победа из глубины решётки", "a win from deep on the grid");
      case "maiden": return L("первая победа в карьере", "a first career win");
      default: return "";
    }
  }

  function spectacleCard(key, data, race) {
    const card = el("section", "race-card race-spec-card");
    card.append(el("h3", null, L("Оценка гонки", "Race rating")));
    const sp = race.spectacle || {};
    if (sp.index == null) {
      card.append(el("p", "hint muted", L("Индекс зрелищности для этой гонки не посчитан.",
        "The spectacle index was not computed for this race.")));
      return card;
    }

    const top = el("div", "race-spec-top");
    top.append(el("span", "race-spec-value", app.num(sp.index, 1)),
      el("span", "race-spec-of", L("из 100", "of 100")));
    card.append(top);
    card.append(app.meter(sp.index, L(`Зрелищность: ${app.int(sp.index)} из 100`,
      `Spectacle: ${app.int(sp.index)} of 100`)));

    const facts = el("div", "race-spec-facts");
    if (sp.pct != null) {
      facts.append(el("span", null, L(`Насыщеннее ${app.pct(sp.pct)} гонок своей эпохи.`,
        `More action than in ${app.pct(sp.pct)} of the races of its era.`)));
    }
    const seasonRaces = (data.races || []).filter((item) => item.spectacle && item.spectacle.index != null);
    if (sp.rank != null && seasonRaces.length) {
      facts.append(el("span", null, L(`Место в сезоне — ${app.ord(sp.rank)} из ${seasonRaces.length}.`,
        `In the season: ${app.ord(sp.rank)} of ${seasonRaces.length}.`)));
    }
    card.append(facts);

    card.append(app.monoHead(L("Вклад признаков", "Feature contribution"),
      L("перцентиль в эпохе", "percentile in the era")));
    const bars = el("div", "race-pct-rows");
    for (const [name, label] of SPECTACLE_PARTS) {
      const value = sp.parts ? sp.parts[name] : null;
      if (!finite(value)) continue;
      const row = el("div", "race-pct-row");
      // У отрыва на финише перцентиль перевёрнут: высокий — значит отрыв маленький.
      row.title = name === "gap12_s"
        ? L(`Перцентиль признака среди гонок окна ±2 сезона: ${app.pct(value)}; меньше отрыв — зрелищнее`,
          `Feature percentile among races of the ±2 season window: ${app.pct(value)}; a smaller margin is more spectacular`)
        : L(`Перцентиль признака среди гонок окна ±2 сезона: ${app.pct(value)}`,
          `Feature percentile among races of the ±2 season window: ${app.pct(value)}`);
      const track = el("div", "race-pct-track");
      const fill = el("span");
      fill.style.width = `${Math.max(0, Math.min(100, 100 * value))}%`;
      track.append(fill);
      row.append(el("span", null, L(label[0], label[1])), track,
        el("span", "race-pct-val", app.pct(value)));
      bars.append(row);
    }
    if (!bars.childElementCount) {
      bars.append(el("p", "hint muted", L("Признаки зрелищности не посчитаны.",
        "The spectacle features were not computed.")));
    }
    card.append(bars);

    const sig = race.sig ? race.sig.drivers : null;
    const sigLine = el("p", "hint race-spec-sig");
    if (sig == null) {
      sigLine.textContent = L("Значимость для титула не посчитана.", "Title significance was not computed.");
    } else {
      let text = L(`Для титула: этап перераспределил ${app.pct(sig)} шансов.`,
        `For the title: the round moved ${app.pct(sig)} of the chances.`);
      const rank = significanceRank(key, race.round, "drivers", data);
      if (rank) {
        text += " " + L(`Значимость — ${app.ord(rank.rank)} в сезоне из ${rank.n}.`,
          `Significance: ${app.ord(rank.rank)} of ${rank.n} in the season.`);
      }
      sigLine.textContent = text;
    }
    card.append(sigLine);

    card.append(el("h4", "race-subhead", L("Медали гонки", "Race medals")));
    const medals = race.medals || [];
    if (!medals.length) {
      card.append(el("p", "hint muted", L("Медалей у этой гонки нет.", "No medals for this race.")));
    } else {
      const list = el("div", "race-medal-list");
      for (const id of medals) {
        const chip = medalChip(id, "race-medal");
        if (!chip) continue;
        const line = el("div", "race-medal-rule");
        line.append(chip, el("span", null, medalRule(id)));
        list.append(line);
      }
      card.append(list);
    }

    card.append(el("p", "race-spec-note", L(
      "Индекс описательный: он считается по фактам с равными весами и сравнивает гонку с гонками " +
      "соседних двух сезонов, а не с оценками болельщиков. Медали отмечают отдельные факты и от " +
      "индекса не зависят, кроме медали зрелищности.",
      "The index is descriptive: it is built from facts with equal weights and compares the race with " +
      "the races of the adjacent two seasons, not with fans' ratings. Medals mark separate facts and do " +
      "not depend on the index, except the spectacle medal.")));
    return card;
  }

  // ---------- влияние гонки ----------
  // Общая логика: до этапа — значение после предыдущего, после — после текущего.
  // У первого этапа «до» нет; у дебютанта посреди сезона тоже.
  function roundIndex(path, round) {
    if (!path || !path.rounds) return -1;
    return path.rounds.findIndex((value) => Number(value) === Number(round));
  }

  // Балл и место одной строкой: «12,4 · 3-е». 0 у места — пилота ещё нет в таблице.
  function scorePlace(score, rank) {
    const value = finite(score) ? app.num(score, 1) : "—";
    const place = rank ? app.ord(rank) : "—";
    return `${value} · ${place}`;
  }

  // Одна строка изменения рейтинга: имя, «было → стало», изменение балла.
  function addMoveRow(box, item) {
    const row = el("div", "race-move");
    row.title = L("Балл и место до и после этапа", "Score and place before and after the round");
    row.append(nameWithStripe(app.name(item.id), item.team));
    const scores = el("span", "race-move-scores");
    scores.append(
      el("span", "race-move-before", scorePlace(item.before, item.beforeRank)),
      el("span", "race-move-arrow", " → "),
      el("span", "race-move-after", scorePlace(item.after, item.afterRank)));
    const delta = el("span", "race-delta");
    if (item.delta == null) {
      delta.classList.add("flat");
      delta.textContent = "—";
    } else if (Math.abs(item.delta) < 0.05) {
      delta.classList.add("flat");
      delta.textContent = "=";
    } else {
      const up = item.delta > 0;
      delta.classList.add(up ? "up" : "down");
      delta.textContent = `${up ? "▲" : "▼"} ${app.signed(item.delta, 1)}`;
    }
    row.append(scores, delta);
    box.append(row);
  }

  // Рейтинг сезона до и после этапа. Балл — та же линейка, что в рейтинге сезона при текущих
  // весах (app.seasonPath); поэтому в начале сезона гонок мало и изменения крупнее.
  function ratingImpactCard(data, race, path) {
    const C = columns(data);
    const card = el("section", "race-card race-impact-rating");
    card.append(el("h3", null, L("Рейтинг сезона: до и после этапа", "Season rating: before and after the round")));
    card.append(el("p", "hint", L("Балл — как в рейтинге сезона при текущих весах. В начале сезона гонок " +
      "мало, поэтому изменения больше.",
      "The score is the same as in the season rating at the current weights. Early in the season there " +
      "are few races, so changes are larger.")));

    const index = roundIndex(path, race.round);
    if (!path || index < 0) {
      card.append(el("p", "hint muted", L("Рейтинг по ходу этого сезона не посчитан.",
        "The rating through this season was not computed.")));
      return card;
    }

    const driverTeam = new Map();
    const seen = new Set();
    const items = [];
    for (const row of race.rows) {
      const driverIndex = row[C.driver];
      const id = data.drivers[driverIndex];
      if (!id || seen.has(id)) continue;
      seen.add(id);
      driverTeam.set(id, data.teams[row[C.team]]);
      const scores = path.scores.get(id);
      const ranks = path.ranks.get(id);
      const after = scores ? scores[index] : NaN;
      const before = index > 0 && scores ? scores[index - 1] : NaN;
      const afterRank = ranks ? ranks[index] : 0;
      const beforeRank = index > 0 && ranks ? ranks[index - 1] : 0;
      const delta = finite(before) && finite(after) ? after - before : null;
      items.push({ id, team: driverTeam.get(id), after, before, afterRank, beforeRank, delta });
    }

    const rows = el("div", "race-moves");

    if (index === 0) {
      card.append(el("p", "hint", L("Это первый этап сезона — рейтинга до него нет.",
        "This is the first round of the season, so there is no rating before it.")));
      items.sort((a, b) => (a.afterRank || 999) - (b.afterRank || 999));
      for (const item of items) addMoveRow(rows, item);
      card.append(rows);
      return card;
    }

    const changed = items.filter((item) => item.delta != null && Math.abs(item.delta) >= 0.05);
    const gains = changed.filter((item) => item.delta > 0).sort((a, b) => b.delta - a.delta);
    const losses = changed.filter((item) => item.delta < 0).sort((a, b) => a.delta - b.delta);
    const top = [...gains.slice(0, 3), ...losses.slice(0, 3)];
    // Остальные — все, кто не попал в тройки выросших и упавших (в том числе с изменениями).
    const topSet = new Set(top);
    const rest = items.filter((item) => !topSet.has(item)).sort((a, b) => {
      const da = a.delta == null ? -1 : Math.abs(a.delta);
      const db = b.delta == null ? -1 : Math.abs(b.delta);
      return db - da || (a.afterRank || 999) - (b.afterRank || 999);
    });
    if (!top.length) {
      items.sort((a, b) => (a.afterRank || 999) - (b.afterRank || 999));
      for (const item of items) addMoveRow(rows, item);
      card.append(rows, el("p", "hint muted", L("Баллы после этого этапа не изменились.",
        "The scores did not change after this round.")));
      return card;
    }
    for (const item of top) addMoveRow(rows, item);
    if (rest.length) {
      const more = el("div", "race-more-list");
      more.hidden = true;
      for (const item of rest) addMoveRow(more, item);
      const button = el("button", "link-btn", L(`Показать остальных (${rest.length})`,
        `Show the rest (${rest.length})`));
      button.type = "button";
      button.setAttribute("aria-expanded", "false");
      button.addEventListener("click", () => {
        more.hidden = !more.hidden;
        button.setAttribute("aria-expanded", String(!more.hidden));
        button.textContent = more.hidden ? L(`Показать остальных (${rest.length})`, `Show the rest (${rest.length})`)
          : L("Свернуть", "Collapse");
      });
      rows.append(button, more);
    }
    card.append(rows);
    return card;
  }

  // Одна таблица зачёта: место после, изменение места, имя, очки и прибавка за этап.
  function champSection(entries, kind, data, race, C) {
    const box = el("div", "race-champ-block");
    box.append(el("h4", "race-subhead", kind === "drivers" ? L("Личный зачёт", "Drivers' championship")
      : L("Кубок конструкторов", "Constructors' championship")));
    const driverTeam = new Map();
    for (const row of race.rows) driverTeam.set(Number(row[C.driver]), data.teams[row[C.team]]);
    const nameOf = (index) => (kind === "drivers" ? app.name(data.drivers[index]) : teamName(data.teams[index]));
    const teamOf = (index) => (kind === "drivers" ? driverTeam.get(Number(index)) || null : data.teams[index]);

    const beforeLeader = entries.find((item) => item[1] === 1);
    const afterLeader = entries.find((item) => item[3] === 1);
    if (beforeLeader && afterLeader && beforeLeader[0] !== afterLeader[0]) {
      box.append(el("p", "race-leader", L(`Лидер сменился: ${nameOf(beforeLeader[0])} → ${nameOf(afterLeader[0])}.`,
        `The leader changed: ${nameOf(beforeLeader[0])} → ${nameOf(afterLeader[0])}.`)));
    }

    const top = entries.filter((item) => item[3] != null && item[3] <= 10).sort((a, b) => a[3] - b[3]);
    if (!top.length) {
      box.append(el("p", "hint muted", L("Зачёта после этого этапа в данных нет.",
        "There is no standings data after this round.")));
      return box;
    }
    const wrap = el("div", "race-table-wrap");
    const table = el("table", "race-table race-champ-table");
    const thead = el("thead");
    const head = el("tr");
    const th = (text, className, title) => {
      const cell = el("th", className, text);
      if (title) cell.title = title;
      return cell;
    };
    head.append(
      th(L("Место", "Pos"), "race-th-pos", L("Место после этапа", "Place after the round")),
      th(L("Изм.", "Change"), "num", L("Изменение места за этап", "Place change over the round")),
      th(kind === "drivers" ? L("Пилот", "Driver") : L("Команда", "Team")),
      th(L("Очки", "Points"), "num"),
      th(L("За этап", "Gain"), "num", L("Прибавка очков за этап", "Points gained in the round")));
    thead.append(head);
    table.append(thead);
    const tbody = el("tbody");
    for (const item of top) {
      const tr = el("tr");
      const change = el("td", "num race-delta");
      if (item[1] == null) {
        change.classList.add("flat");
        change.textContent = "—";
      } else {
        const move = item[1] - item[3];
        if (move > 0) {
          change.classList.add("up");
          change.textContent = `▲ ${move}`;
        } else if (move < 0) {
          change.classList.add("down");
          change.textContent = `▼ ${Math.abs(move)}`;
        } else {
          change.classList.add("flat");
          change.textContent = "=";
        }
      }
      const gain = finite(item[4]) && finite(item[2]) ? item[4] - item[2] : null;
      const gainCell = el("td", `num race-delta${gain > 0 ? " up" : gain < 0 ? " down" : " flat"}`,
        pointsSigned(gain));
      tr.append(
        el("td", "race-pos", app.int(item[3])),
        change,
        el("td", null, ""),
        el("td", "num", finite(item[4]) ? pointsText(item[4]) : "—"),
        gainCell);
      tr.children[2].append(nameWithStripe(nameOf(item[0]), teamOf(item[0])));
      tbody.append(tr);
    }
    table.append(tbody);
    wrap.append(table);
    box.append(wrap);
    return box;
  }

  function champImpactCard(data, race) {
    const C = columns(data);
    const card = el("section", "race-card race-champ");
    card.append(el("h3", null, L("Личный зачёт и Кубок", "Championship and Cup")));
    const medals = race.medals || [];
    if (medals.includes("title")) {
      card.append(el("p", "race-decided", L("В этой гонке решился титул.",
        "The drivers' title was decided in this race.")));
    }
    if (medals.includes("cup")) {
      card.append(el("p", "race-decided", L("В этой гонке решился Кубок.",
        "The constructors' title was decided in this race.")));
    }
    const champ = race.champ || {};
    card.append(champSection(champ.drivers || [], "drivers", data, race, C));
    card.append(champSection(champ.teams || [], "teams", data, race, C));
    return card;
  }

  // F1.5: та же таблица, что на странице сезона, но срезом до и после этапа.
  function f15ImpactCard(key, race) {
    const season = app.F15 && app.F15.seasons ? app.F15.seasons[String(key)] : null;
    if (!season) return null;
    const card = el("section", "race-card race-f15");
    card.append(el("h3", null, L("F1.5: до и после этапа", "F1.5: before and after the round")));
    const excluded = app.f15Choice.get(String(key)) || new Set(season.top || []);
    const excludedNames = [...excluded].map(teamName);
    card.append(el("p", "hint", excludedNames.length
      ? L(`Исключены: ${excludedNames.join(", ")}.`, `Excluded: ${excludedNames.join(", ")}.`)
      : L("Никто не исключён.", "No teams excluded.")));

    const rounds = (season.events || []).map((event) => Number(event[0]));
    const index = rounds.indexOf(Number(race.round));
    const after = app.f15Standings(season, excluded, Number(race.round));
    const before = index > 0 ? app.f15Standings(season, excluded, rounds[index - 1]) : { rows: [], cons: [] };
    if (index === 0) {
      card.append(el("p", "hint", L("Это первый этап сезона — таблицы до него нет.",
        "This is the first round of the season, so there is no table before it.")));
    } else if (index < 0) {
      card.append(el("p", "hint", L("В данных F1.5 этого этапа нет — таблица только после него.",
        "F1.5 data has no such round, so the table is shown after it only.")));
    }

    const table = (rows, beforeRows, kind) => {
      const box = el("div", "race-f15-block");
      box.append(el("h4", "race-subhead", kind === "drivers" ? L("Пилоты", "Drivers") : L("Команды", "Teams")));
      const top = rows.slice(0, 10);
      if (!top.length) {
        box.append(el("p", "hint muted", L("Нет данных F1.5 после этапа.", "No F1.5 data after the round.")));
        return box;
      }
      const beforeRank = new Map(beforeRows.map((item, i) => [item.id, i + 1]));
      const wrap = el("div", "race-table-wrap");
      const tableNode = el("table", "race-table race-f15-table");
      const thead = el("thead");
      const head = el("tr");
      const th = (text, className, title) => {
        const cell = el("th", className, text);
        if (title) cell.title = title;
        return cell;
      };
      head.append(
        th(L("Место", "Pos"), "race-th-pos", L("Место после этапа", "Place after the round")),
        th(L("Было", "Before"), "num", L("Место до этапа", "Place before the round")),
        th(kind === "drivers" ? L("Пилот", "Driver") : L("Команда", "Team")),
        th(L("Очки", "Points"), "num"));
      thead.append(head);
      tableNode.append(thead);
      const tbody = el("tbody");
      top.forEach((item, i) => {
        const tr = el("tr");
        const team = kind === "drivers" ? item.team : item.id;
        const label = kind === "drivers" ? app.name(item.id) : teamName(item.id);
        tr.append(
          el("td", "race-pos", app.int(i + 1)),
          el("td", "num", beforeRank.has(item.id) ? app.int(beforeRank.get(item.id)) : "—"),
          el("td", null, ""),
          el("td", "num", pointsText(item.pts)));
        tr.children[2].append(nameWithStripe(label, team));
        tbody.append(tr);
      });
      tableNode.append(tbody);
      wrap.append(tableNode);
      box.append(wrap);
      return box;
    };

    card.append(table(after.rows, before.rows, "drivers"));
    card.append(table(after.cons, before.cons, "teams"));
    return card;
  }

  // Место этапа по значимости в сезоне: у пилотов — по указателю DATA.races, у команд — по
  // значимости из загруженного файла сезона (в указателе лежит только значимость пилотов).
  function significanceRank(key, round, kind, data) {
    const list = kind === "drivers"
      ? ((app.DATA.races || {})[String(key)] || []).map((item) => [Number(item[0]), item[3]])
      : ((data && data.races) || []).map((item) => [Number(item.round), item.sig ? item.sig.teams : null]);
    const values = list.map(([, value]) => value).filter(finite).map(Number);
    const current = list.find(([value]) => value === Number(round));
    if (!current || !finite(current[1])) return null;
    return { rank: 1 + values.filter((value) => value > Number(current[1])).length, n: values.length };
  }

  // Таблица калибровки модели шансов: корзины шанса, число случаев, средний прогноз и факт.
  // Нужна и в карточке шансов, и в блоке «Как считается»; цифры — из meta.race_analysis.backtest.
  function calibrationTable() {
    const analysis = app.meta && app.meta.race_analysis;
    const backtest = analysis && analysis.backtest;
    const calibration = backtest ? (backtest.calibration || []).filter((bin) => bin.n > 0) : [];
    if (!calibration.length) return null;
    const wrap = el("div", "race-table-wrap");
    const table = el("table", "race-table race-checks-table");
    const thead = el("thead");
    const head = el("tr");
    head.append(el("th", null, L("Шанс, %", "Chance, %")), el("th", "num", L("Случаев", "Cases")),
      el("th", "num", L("Прогноз", "Predicted")), el("th", "num", L("Факт", "Actual")));
    thead.append(head);
    table.append(thead);
    const tbody = el("tbody");
    for (const bin of calibration) {
      const tr = el("tr");
      tr.append(
        el("td", null, `${app.pct(bin.lo)}–${app.pct(bin.hi)}`),
        el("td", "num", app.int(bin.n)),
        el("td", "num", app.pct(bin.mean_p)),
        el("td", "num", app.pct(bin.freq)));
      tbody.append(tr);
    }
    table.append(tbody);
    wrap.append(table);
    return wrap;
  }

  // Одна строка о проверках модели шансов; раскрывается таблицей калибровки.
  function oddsCheckLine() {
    const analysis = app.meta && app.meta.race_analysis;
    const backtest = analysis && analysis.backtest;
    if (!backtest || !finite(backtest.model) || !finite(backtest.rule)) return null;
    const details = el("details", "race-checks");
    details.append(el("summary", null, L(
      `Проверки модели: Брайер ${app.num(backtest.model, 2)} против ${app.num(backtest.rule, 2)} у правила ` +
      `«лидер станет чемпионом»; калибровка — ${app.num(backtest.cal_error, 1)} п.п.`,
      `Model checks: Brier ${app.num(backtest.model, 2)} vs ${app.num(backtest.rule, 2)} for the ` +
      `“leader becomes champion” rule; calibration — ${app.num(backtest.cal_error, 1)} pp.`)));
    const calibration = calibrationTable();
    if (calibration) details.append(calibration);
    const quarters = (backtest.quarters || []).filter((quarter) => finite(quarter.brier_model));
    if (quarters.length) {
      details.append(el("p", "hint", L("Брайер по четвертям сезона (модель / правило): " +
        quarters.map((quarter) => `${quarter.quarter}: ${app.num(quarter.brier_model, 2)} / ` +
          `${app.num(quarter.brier_rule, 2)}`).join(", ") + ".",
        "Brier by quarter of the season (model / rule): " +
        quarters.map((quarter) => `${quarter.quarter}: ${app.num(quarter.brier_model, 2)} / ` +
          `${app.num(quarter.brier_rule, 2)}`).join(", ") + ".")));
    }
    return details;
  }

  // «Шансы по ходу сезона»: p после каждого этапа у претендентов (максимум за сезон ≥ 10%).
  function drawOddsChart(node, key, data, race, kind, colorOf, C) {
    if (!window.echarts) {
      node.replaceWith(el("p", "hint muted", L("График не загрузился (нет доступа к ECharts).",
        "The chart did not load (no access to ECharts).")));
      return null;
    }
    const races = data.races || [];
    const rounds = races.map((item) => Number(item.round));
    const maxP = new Map();
    for (const item of races) {
      for (const entry of (item.odds && item.odds[kind]) || []) {
        const p = finite(entry[2]) ? entry[2] : 0;
        if (!maxP.has(entry[0]) || p > maxP.get(entry[0])) maxP.set(entry[0], p);
      }
    }
    const contenders = [...maxP].filter(([, p]) => p >= 0.10).sort((a, b) => b[1] - a[1])
      .map(([index]) => index);
    if (!contenders.length) {
      node.replaceWith(el("p", "hint muted", L("За сезон ни у кого шанс не поднимался выше 10%.",
        "No one's chance rose above 10% during the season.")));
      return null;
    }
    const color = app.palette();
    const label = (index) => (kind === "teams" ? teamName(data.teams[index]) : app.name(data.drivers[index]));
    const values = (index) => races.map((item) => {
      const entry = ((item.odds && item.odds[kind]) || []).find((row) => Number(row[0]) === Number(index));
      const p = entry && finite(entry[2]) ? entry[2] : 0;
      return Math.round(1000 * p) / 10;
    });
    const series = contenders.map((index) => ({
      name: label(index), type: "line", color: colorOf(index), lineStyle: { width: 2 },
      symbol: "circle", symbolSize: 6, showSymbol: false,
      itemStyle: { borderColor: color.surface, borderWidth: 2 }, data: values(index),
    }));
    const current = rounds.indexOf(Number(race.round));
    if (current >= 0) {
      series[0].markLine = {
        symbol: "none", silent: true,
        lineStyle: { color: color.muted, type: "dashed", width: 1 },
        label: { formatter: L("этап", "round"), color: color.muted, position: "insideEndTop" },
        data: [{ xAxis: current }],  // на оси категорий число — номер позиции, а не значение
      };
    }
    const chart = window.echarts.init(node, null, { renderer: "svg" });
    charts.push(chart);
    const percent = (value) => `${app.num(value, 1)}%`;
    chart.setOption({
      animation: false,
      textStyle: { fontFamily: app.FONT },
      legend: { type: "scroll", top: 0, left: 0, data: contenders.map(label),
        textStyle: { color: color.text2 }, itemWidth: 16, itemHeight: 8 },
      grid: { left: 4, right: 16, top: 44, bottom: 4, containLabel: true },
      tooltip: {
        trigger: "axis", backgroundColor: color.surface, borderColor: color.border,
        textStyle: { color: color.text1, fontSize: 13 },
        axisPointer: { type: "line", lineStyle: { color: color.axis, width: 1 } },
        formatter: (params) => {
          const i = params[0].dataIndex;
          const rows = params.filter((param) => param.value > 0).sort((a, b) => b.value - a.value)
            .map((param) => `<div><span style="color:${param.color}">●</span> ` +
              `${app.esc(param.seriesName)}: <b>${percent(param.value)}</b></div>`);
          return `<div style="margin-bottom:4px">${escRound(key, rounds[i])}</div>` + rows.join("");
        },
      },
      xAxis: { type: "category", data: rounds, boundaryGap: false,
        axisLine: { lineStyle: { color: color.axis } }, axisTick: { show: false },
        axisLabel: { color: color.muted, hideOverlap: true } },
      yAxis: { type: "value", min: 0, max: 100, interval: 25,
        axisLabel: { color: color.muted, formatter: "{value}%" },
        splitLine: { lineStyle: { color: color.grid, width: 1 } } },
      series,
    });
    node.setAttribute("role", "img");
    const what = kind === "drivers" ? L("на титул", "title") : L("на Кубок", "constructors'");
    node.setAttribute("aria-label", L(`Шансы ${what} после каждого этапа. Претенденты: ` +
      `${contenders.map(label).join(", ")}.`, `${kind === "drivers" ? "Title" : "Constructors'"} chances ` +
      `after each round. Contenders: ${contenders.map(label).join(", ")}.`));
    return chart;
  }

  const escRound = (key, round) => `${app.gpName(key, round)} · ${L(`${round}-й этап`, `round ${round}`)}`;

  // Шансы на титул: полосы «до → после» у тех, у кого шанс выше 0,5%, значимость этапа и
  // график по ходу сезона. Переключатель меняет пилотов на команды и обратно.
  function oddsImpactCard(key, data, race) {
    const C = columns(data);
    const card = el("section", "race-card race-odds");
    card.append(el("h3", null, L("Шансы на титул", "Title chances")));
    const tabs = el("div", "seg race-odds-tabs");
    tabs.setAttribute("role", "group");
    tabs.setAttribute("aria-label", L("Пилоты или команды", "Drivers or teams"));
    const body = el("div", "race-odds-body");
    const driverTeam = new Map();
    for (const row of race.rows) driverTeam.set(Number(row[C.driver]), data.teams[row[C.team]]);
    const teamOf = (kind, index) => (kind === "teams" ? data.teams[index] : driverTeam.get(Number(index)) || null);
    const labelOf = (kind, index) => (kind === "teams" ? teamName(data.teams[index]) : app.name(data.drivers[index]));
    let kind = "drivers";

    const render = () => {
      if (oddsChart) dropChart(oddsChart);
      body.replaceChildren();
      const sig = race.sig ? race.sig[kind] : null;
      const what = kind === "drivers" ? L("на титул", "title") : L("на Кубок", "constructors'");
      let line = sig == null
        ? L("Значимость этапа не посчитана.", "The round's significance was not computed.")
        : L(`Этап перераспределил ${app.pct(sig)} шансов ${what}.`,
          `The round moved ${app.pct(sig)} of the ${what} chances.`);
      const rank = significanceRank(key, race.round, kind, data);
      if (rank && sig != null) {
        line += " " + L(`Место этапа по значимости — ${rank.rank}-е в сезоне (из ${rank.n}).`,
          `By significance the round is ${app.ord(rank.rank)} of ${rank.n} in the season.`);
      }
      body.append(el("p", "hint race-odds-sig", line));

      const palette = seriesPalette();
      const used = new Set();
      const colors = new Map();
      const colorOf = (index) => {
        if (colors.has(index)) return colors.get(index);
        let hex = app.teamColor(teamOf(kind, index));
        if (!hex || used.has(hex)) hex = palette.find((value) => !used.has(value))
          || palette[used.size % palette.length] || "#4b8fe8";
        used.add(hex);
        colors.set(index, hex);
        return hex;
      };
      const entries = ((race.odds && race.odds[kind]) || [])
        .filter((entry) => (entry[1] || 0) > 0.005 || (entry[2] || 0) > 0.005)
        .sort((a, b) => Math.max(b[1] || 0, b[2] || 0) - Math.max(a[1] || 0, a[2] || 0));
      if (!entries.length) {
        body.append(el("p", "hint muted", L("Ни у кого шанс не выше 0,5%.",
          "No one has a chance above 0.5%.")));
      } else {
        const list = el("div", "race-odds-list");
        for (const entry of entries) {
          const index = entry[0];
          const before = entry[1] || 0;
          const after = entry[2] || 0;
          const hex = colorOf(index);
          const item = el("div", "race-odds-item");
          item.title = L(`Шанс до этапа: ${app.pct(before)}; после: ${app.pct(after)}`,
            `Chance before the round: ${app.pct(before)}; after: ${app.pct(after)}`);
          const head = el("div", "race-odds-head");
          head.append(nameWithStripe(labelOf(kind, index), teamOf(kind, index)),
            el("span", "race-odds-pcts", `${app.pct(before)} → ${app.pct(after)}`));
          const pair = el("div", "race-odds-pair");
          const bar = (label, value, className) => {
            const row = el("div", "race-odds-line");
            const track = el("div", "race-odds-track");
            const fill = el("span", className);
            fill.style.width = `${Math.max(0, Math.min(100, 100 * value))}%`;
            if (className === "after") fill.style.background = hex;
            track.append(fill);
            row.append(el("span", null, label), track);
            return row;
          };
          pair.append(bar(L("до", "before"), before, "before"), bar(L("после", "after"), after, "after"));
          item.append(head, pair);
          list.append(item);
        }
        body.append(list);
      }

      body.append(app.monoHead(L("Шансы по ходу сезона", "Chances through the season"),
        L("после каждого этапа", "after each round")));
      const chartBox = el("div", "race-chart");
      body.append(chartBox);
      oddsChart = drawOddsChart(chartBox, key, data, race, kind, colorOf, C);

      const done = (app.meta.season_races || {})[String(key)];
      if (done && done.scheduled && done.completed != null && done.completed < done.scheduled) {
        body.append(el("p", "hint", L(`Шансы сейчас: сыграно ${done.completed} из ${done.scheduled} этапов.`,
          `Chances now: ${done.completed} of ${done.scheduled} rounds played.`)));
      }
      const checks = oddsCheckLine();
      if (checks) body.append(checks);
    };

    const buttons = [["drivers", L("Пилоты", "Drivers")], ["teams", L("Команды", "Teams")]]
      .map(([value, text]) => {
        const button = el("button", null, text);
        button.type = "button";
        button.dataset.kind = value;
        button.addEventListener("click", () => {
          if (kind === value) return;
          kind = value;
          syncTabs();
          render();
        });
        return button;
      });
    const syncTabs = () => {
      for (const button of buttons) button.setAttribute("aria-pressed", String(button.dataset.kind === kind));
    };
    syncTabs();
    tabs.append(...buttons);
    card.append(tabs, body);
    // Графику нужен настоящий размер: карточка сначала встаёт в вид, потом рисуем.
    card.init = render;
    return card;
  }

  // ---------- «Как считается» ----------
  // Сворачиваемый блок в конце разбора: что значит каждая часть и чем она проверена.
  // Цифры проверок, пороги медалей и параметры шансов — из meta.race_analysis (их пишет
  // пайплайн), веса групп — текущие веса страницы; вручную в тексте цифр нет.
  function methodSection(title, children) {
    const section = el("div", "race-method-sec");
    section.append(el("h4", "race-subhead race-method-title", title));
    for (const child of children) if (child) section.append(child);
    return section;
  }

  const methodText = (text) => el("p", "race-method-text", text);

  // Группы оценки за гонку и их текущие веса; у нулевой группы так и видно, что в итог она не идёт.
  function groupWeightsLine() {
    const weights = app.weightsFor(false) || {};
    const parts = RACE_GROUPS.map((id) => {
      const pair = GROUP_LABEL[id] || [id, id];
      const name = L(pair[0], pair[1]);
      const value = Number(weights[id]);
      return Number.isFinite(value) ? `${name} ${app.int(value)}%` : name;
    });
    return parts.join(" · ");
  }

  // Доля гонок с 2016 года, где выбор болельщиков совпал с нашим героем / попал в тройку.
  function dotdChecks(scores) {
    const parts = [];
    if (finite(scores.dotd_hero)) {
      parts.push(L(`выбор болельщиков совпал с нашим героем в ${app.pct(scores.dotd_hero)} гонок`,
        `the fans' pick matched our hero in ${app.pct(scores.dotd_hero)} of races`));
    }
    if (finite(scores.dotd_top3)) {
      parts.push(L(`попал в нашу тройку лучших в ${app.pct(scores.dotd_top3)} гонок`,
        `it was in our top three in ${app.pct(scores.dotd_top3)} of races`));
    }
    if (!parts.length) return null;
    return L(`совпадение с голосованием болельщиков — ${parts.join(", ")} ` +
      "(при случайном выборе было бы около 5% и 15%)",
    `agreement with the fans' vote — ${parts.join(", ")} ` +
      "(random choice would give about 5% and 15%)");
  }

  function methodCard() {
    const analysis = (app.meta && app.meta.race_analysis) || {};
    const scores = analysis.scores || {};
    const backtest = analysis.backtest || {};
    const card = el("section", "race-card race-method");
    const details = el("details", "race-method-details");
    details.append(el("summary", "race-method-summary", L("Как считается", "How it is calculated")));
    const body = el("div", "race-method-body");
    details.append(body);
    card.append(details);

    // 1. Оценка за гонку.
    const rating = [
      methodText(L(
        "Каждый старт оценивается той же схемой, что рейтинг сезона: признак → z-оценка среди всех " +
        "стартов сезона, затем среднее по группе, нормировка групп, взвешенная сумма и шкала 50 + 15·z. " +
        "Пул — все старты сезона, поэтому 50 — типичный старт сезона, а не типичный пилот; " +
        "«Гонщик дня» в оценку не входит.",
        "Each start is rated with the same scheme as the season rating: a feature → z-score across all " +
        "starts of the season, then the group mean, group normalisation, a weighted sum and the " +
        "50 + 15·z scale. The pool is all starts of the season, so 50 is a typical start of the season, " +
        "not a typical driver; the fans' Driver of the Day does not count.")),
      methodText(L("Группы и веса сейчас: ", "Groups and current weights: ") + groupWeightsLine() + "."),
      methodText(L(
        "Сход не по вине пилота оценивается по части гонки — квалификация, темп до схода и первый круг; " +
        "своя ошибка даёт ноль очков за результат, остальные группы считаются как обычно.",
        "A retirement not caused by the driver is rated on the part of the race — qualifying, pace before " +
        "the stop and the first lap; the driver's own mistake gives zero points for the result while the " +
        "other groups are counted as usual.")),
    ];
    const checks = [];
    if (finite(scores.reliability)) checks.push(L(
      `повторяемость по нечётным и чётным этапам — ${app.num(scores.reliability, 2)}`,
      `repeatability across odd and even rounds — ${app.num(scores.reliability, 2)}`));
    if (finite(scores.vs_season)) checks.push(L(
      `связь со средним рейтингом сезона — ${app.num(scores.vs_season, 2)}`,
      `correlation with the average season rating — ${app.num(scores.vs_season, 2)}`));
    const dotd = dotdChecks(scores);
    if (dotd) checks.push(dotd);
    if (checks.length) rating.push(methodText(L("Проверки: ", "Checks: ") + checks.join("; ") + "."));
    body.append(methodSection(L("Оценка за гонку", "Race rating"), rating));

    // 2. Герой, разочарование, недооценённое.
    const heroRules = el("ul", "race-method-list");
    for (const text of [
      L("Герой гонки — лучший по выступлению относительно машины (среднее оценок групп «Сверх уровня " +
        "машины» и «Против напарника») среди проехавших гонку; при равенстве — выше балл.",
        "Hero of the race — the best drive relative to the car (the mean of the “Above the car” and " +
        "“Vs teammate” groups) among those who finished the race; a tie goes to the higher score."),
      L("Главное разочарование — худший по очкам сверх ожиданий машины (ниже нуля) среди проехавших " +
        "гонку или сошедших по своей ошибке, кто проиграл напарнику или ехал без дуэли.",
        "Biggest disappointment — the worst points above the car's expectation (below zero) among those " +
        "who finished or retired through their own error, who lost to their teammate or had no duel."),
      L("Недооценённое выступление — лучший по тому же выступлению относительно машины из тройки, " +
        "кто не на подиуме, не герой гонки и не сошёл не по своей вине.",
        "Underrated drive — the best of the top three relative to the car who was not on the podium, " +
        "is not the hero and did not retire through no fault of their own."),
    ]) heroRules.append(el("li", null, text));
    body.append(methodSection(L("Герой, разочарование, недооценённое",
      "Hero, disappointment, underrated"), [heroRules]));

    // 3. Зрелищность.
    const closeGap = finite(analysis.close_gap_s) ? app.num(analysis.close_gap_s, 1) : null;
    const features = SPECTACLE_PARTS.map(([id, label]) => (id === "close_share" && closeGap
      ? L(`борьба в пределах ${closeGap} с`, `racing within ${closeGap} s`)
      : L(label[0], label[1]).toLowerCase())).join(", ");
    body.append(methodSection(L("Зрелищность", "Spectacle"), [methodText(L(
      `Описательный индекс по восьми фактам: ${features}. Каждый факт — перцентиль гонки среди гонок ` +
      "сезонов ±2 года; у отрыва на финише направление обратное (меньше — зрелищнее). Веса равные, " +
      "рейтинги болельщиков не используются: индекс говорит о насыщенности фактов, а не о том, " +
      "понравилась ли гонка.",
      `A descriptive index over eight facts: ${features}. Each fact is the race's percentile among the ` +
      "races of the seasons ±2 years away; the winner's margin is reversed (smaller is more spectacular). " +
      "Weights are equal and fans' ratings are not used: the index measures how eventful the facts were, " +
      "not whether the race was enjoyed."))]));

    // 4. Медали — правила и пороги те же, что в карточке оценки гонки (medalRule).
    const medalList = el("div", "race-medal-list");
    for (const id of Object.keys(MEDALS)) {
      const chip = medalChip(id, "race-medal");
      if (!chip) continue;
      const line = el("div", "race-medal-rule");
      line.append(chip, el("span", null, medalRule(id)));
      medalList.append(line);
    }
    body.append(methodSection(L("Медали", "Medals"), [
      methodText(L("Медаль отмечает отдельный факт, правило одно для всех; от индекса зрелищности " +
        "зависит только медаль зрелищности. Пороги — из того же расчёта, что и сами медали.",
        "A medal marks a separate fact and the rule is the same for everyone; only the spectacle " +
        "medal depends on the spectacle index. The thresholds come from the same calculation as the " +
        "medals themselves.")),
      medalList,
    ]));

    // 5. Шансы на титул и значимость.
    const sims = finite(analysis.sims) ? app.int(analysis.sims) : null;
    const k0 = finite(analysis.k0) ? app.int(analysis.k0) : null;
    const odds = [methodText(sims && k0
      ? L(`Остаток сезона разыгрывается ${sims} раз копиями уже прошедших уикендов этого сезона: очки ` +
        "копируются вместе с соотношениями сил. С вероятностью k0 / (k + k0) очки копии переставляются " +
        `случайно между стартовавшими — это сжатие к равным шансам с силой k0 = ${k0}, чтобы первая ` +
        "гонка не решала титул (k — число сыгранных этапов). Значимость этапа — половина суммы изменений " +
        "шансов всех участников, то есть какая доля шансов сменила владельца.",
        `The rest of the season is played out ${sims} times with copies of the weekends already held ` +
        "this season: points are copied together with the balance of power. With probability " +
        `k0 / (k + k0) the copied points are shuffled randomly among the starters — a shrink towards ` +
        `equal chances with strength k0 = ${k0}, so the first race does not decide the title (k is the ` +
        "number of rounds played). The significance of a round is half the sum of all participants' " +
        "chance changes, i.e. what share of the chances changed hands.")
      : L("Остаток сезона разыгрывается копиями уже прошедших уикендов с сжатием к равным шансам; " +
        "значимость этапа — половина суммы изменений шансов всех участников.",
        "The rest of the season is played out with copies of the weekends already held and a shrink " +
        "towards equal chances; a round's significance is half the sum of all participants' chance changes."))];
    const backtestChecks = [];
    if (finite(backtest.model) && finite(backtest.rule)) backtestChecks.push(L(
      `оценка Брайера модели — ${app.num(backtest.model, 2)} против ${app.num(backtest.rule, 2)} ` +
      "у правила «лидер станет чемпионом» (меньше — лучше)",
      `the model's Brier score — ${app.num(backtest.model, 2)} vs ${app.num(backtest.rule, 2)} for the ` +
      "“leader becomes champion” rule (lower is better)"));
    if (finite(backtest.cal_error)) backtestChecks.push(L(
      `средняя ошибка калибровки — ${app.num(backtest.cal_error, 1)} п.п.`,
      `mean calibration error — ${app.num(backtest.cal_error, 1)} pp.`));
    if (backtestChecks.length) {
      odds.push(methodText(L("Проверки на завершённых сезонах", "Checks on completed seasons") +
        (finite(backtest.n) ? L(` (прогнозов: ${app.int(backtest.n)})`, ` (predictions: ${app.int(backtest.n)})`) : "") +
        ": " + backtestChecks.join("; ") + "."));
    }
    const calibration = calibrationTable();
    if (calibration) {
      odds.push(methodText(L("Калибровка по корзинам шансов: прогноз — средний шанс модели, " +
        "факт — как часто он сбылся.",
        "Calibration by chance bin: predicted is the model's mean chance, actual is how often it came true.")));
      odds.push(calibration);
    }
    body.append(methodSection(L("Шансы на титул и значимость", "Title chances and significance"), odds));

    // 6. Данные. Год начала окна — из meta.period (с него есть круги RaceData), решения стюардов —
    // из meta.fia_from; год начала голосования «Гонщик дня» отдельным полем в meta не хранится.
    const firstSeason = app.meta && app.meta.period ? app.int(app.meta.period[0]) : "1996";
    const fiaFrom = app.meta && app.meta.fia_from != null ? app.int(app.meta.fia_from) : "2019";
    body.append(methodSection(L("Данные", "Data"), [methodText(L(
      `Круги и пит-стопы — RaceData с ${firstSeason} года; решения стюардов — с ${fiaFrom}; голосование ` +
      "«Гонщик дня» — с 2016 года. Данных о шинах нет, поэтому стратегия видна только по пит-стопам.",
      `Laps and pit stops come from RaceData since ${firstSeason}; stewards' decisions since ${fiaFrom}; ` +
      "the Driver of the Day vote since 2016. There is no tyre data, so strategy is visible only through " +
      "pit stops."))]));
    return card;
  }

  // ---------- полный вид ----------
  function draw(view, key, data, race) {
    view.replaceChildren();
    view.append(headerBlock(key, race.round, race));
    const grid = el("div", "race-grid");
    const scores = ratingsFor(data, app.weightsFor(false))(race);
    grid.append(resultsCard(data, race, scores), heroesCard(data, race), factsCard(race));
    view.append(grid);

    // Ход гонки: график по кругам, ожидание и факт, зрелищность и разложение места.
    // Разложение — во всю ширину: под ним таблица всех пилотов.
    const progress = el("section", "race-progress-block");
    progress.append(el("h2", "race-section-title", L("Ход гонки", "Race progress")));
    const progressGrid = el("div", "race-grid race-progress-grid");
    const laps = lapsCard(data, race);
    const expected = expectedCard(data, race);
    const spectacle = spectacleCard(key, data, race);
    const waterfall = waterfallCard(data, race);
    for (const card of [laps, expected, spectacle, waterfall]) progressGrid.append(card);
    progress.append(progressGrid);
    view.append(progress);

    const impact = el("section", "race-impact-block");
    impact.append(el("h2", "race-section-title", L("Влияние гонки", "Race impact")));
    const impactGrid = el("div", "race-grid race-impact-grid");
    const odds = oddsImpactCard(key, data, race);
    for (const card of [ratingImpactCard(data, race, app.seasonPath(key)), champImpactCard(data, race),
      f15ImpactCard(key, race), odds]) {
      if (card) impactGrid.append(card);
    }
    impact.append(impactGrid);
    view.append(impact);

    // В конце — свёрнутый блок «Как считается»: что значит каждая часть и чем она проверена.
    view.append(methodCard());

    // Графикам нужен настоящий размер: карточки сначала встают в вид, потом рисуем.
    for (const card of [laps, odds]) if (card && card.init) card.init();
    progressSync = () => {
      for (const card of [laps, expected, waterfall]) if (card.sync) card.sync();
    };
  }

  // Сообщение вместо вида: нет данных сезона, файл не загрузился, гонки нет.
  function message(view, key, round, text, retry) {
    view.replaceChildren();
    view.append(headerBlock(key, round, null));
    const box = el("p", "empty race-message", text);
    view.append(box);
    if (retry) {
      const button = el("button", "link-btn", L("Повторить загрузку", "Try loading again"));
      button.type = "button";
      button.addEventListener("click", retry);
      view.append(button);
    }
  }

  window.F1Race = {
    // api — общие данные и функции страницы (app.js, window.F1App)
    mount(api) {
      app = api;
      window.addEventListener("resize", () => charts.forEach((chart) => chart.resize()));
    },
    // Открыть вид разбора гонки: route = { season, round, driver }
    show(route) {
      const generation = ++token;
      releaseCharts();
      progressSync = null;
      openDriver = route.driver || null;
      const view = $("race-view");
      const key = route.season == null ? "" : String(route.season);
      const rounds = (app.DATA.races || {})[key];
      const round = Number(route.round);
      if (!rounds || !rounds.length) {
        message(view, key, round, L(`Для сезона ${key} нет разбора гонок.`,
          `No race analysis for the ${key} season.`));
        return;
      }
      view.replaceChildren();
      view.append(headerBlock(key, round, null));
      view.append(el("p", "race-loading", L("Загрузка…", "Loading…")));
      loadSeason(key, (ok) => {
        if (generation !== token) return;
        if (!ok) {
          message(view, key, round, L("Не удалось загрузить данные сезона. Проверьте файл data/races/" +
            `${key}.js.`, `Could not load the season data. Check the file data/races/${key}.js.`),
          () => {
            failed.delete(key);
            window.F1Race.show({ season: key, round, driver: openDriver });
          });
          return;
        }
        const data = window.F1_RACES[key];
        const race = data && data.races.find((item) => Number(item.round) === round);
        if (!race) {
          message(view, key, round, L("В данных сезона нет этой гонки.", "This race is not in the season data."));
          return;
        }
        draw(view, key, data, race);
      });
    },
    // Вид разбора закрыт — освободить графики и не дать догрузке перерисовать скрытый вид
    hide() {
      token += 1;
      openDriver = null;
      progressSync = null;
      releaseCharts();
      const view = $("race-view");
      if (view) view.replaceChildren();
    },
    // Плитки «Гонки сезона» под рейтингом сезона; key = null — не сезон, блок скрыт
    season(key) {
      const card = $("races-card");
      const link = $("races-link");
      const list = key && app.DATA.races ? app.DATA.races[String(key)] : null;
      if (!key || !list || !list.length) {
        card.hidden = true;
        link.hidden = true;
        card.replaceChildren();
        return;
      }
      card.hidden = false;
      link.hidden = false;
      card.replaceChildren();
      const head = el("div", "sec-head");
      const title = el("h2", null, L(`Гонки сезона ${key}`, `Races of the ${key} season`));
      title.id = "races-title";
      head.append(title, el("span", "hint", L("Нажмите на этап — откроется разбор гонки.",
        "Click a round to open the race analysis.")));
      card.append(head);

      const grid = el("div", "races-grid");
      for (const [round, winner, spectacle, , medals] of list) {
        const tile = el("button", "races-tile");
        tile.type = "button";
        tile.addEventListener("click", () => app.openRace(String(key), round));
        const top = el("div", "races-top");
        top.append(el("span", "races-round", `${app.int(round)}.`),
          el("span", "races-gp", app.gpName(key, round)));
        const winnerName = winner ? app.name(winner) : L("победитель неизвестен", "winner unknown");
        tile.append(top, el("span", "races-winner", winnerName));

        const spec = el("div", "races-spec");
        spec.title = spectacle == null ? L("Зрелищность: нет данных", "Spectacle: no data")
          : L(`Зрелищность: ${app.num(spectacle, 1)} из 100`, `Spectacle: ${app.num(spectacle, 1)} of 100`);
        spec.append(el("span", "races-spec-val", spectacle == null ? "—" : app.num(spectacle, 1)));
        const bar = el("div", "races-bar");
        const fill = el("span");
        fill.style.width = `${spectacle == null ? 0 : Math.max(0, Math.min(100, spectacle))}%`;
        bar.append(fill);
        spec.append(bar);
        tile.append(spec);

        if (medals && medals.length) {
          const chips = el("div", "races-medals");
          for (const id of medals) {
            const chip = medalChip(id, "races-medal");
            if (chip) chips.append(chip);
          }
          tile.append(chips);
        }
        tile.setAttribute("aria-label", L(`Разбор гонки: этап ${round}, ${app.gpName(key, round)}, ` +
          `победитель ${winnerName}`, `Race analysis: round ${round}, ${app.gpName(key, round)}, ` +
          `winner ${winnerName}`));
        grid.append(tile);
      }
      card.append(grid);
    },
  };
})();
