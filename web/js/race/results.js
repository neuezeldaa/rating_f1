/* Итоги гонки: старт, ожидание и финиш на одной шкале, оценка за гонку и расшифровка по группам;
 * второй вид — линии «старт → финиш». Ожидание места (exp_finish) — где в среднем финишируют машины
 * такого же уровня с такого же места на старте; цифры точности — из meta.race_analysis.expectation. */
(function (F1) {
  "use strict";

  const {
    meta, num, int, ord, signed, name, teamColor, monoHead, meter, segmented, store, L, el,
  } = F1.core;
  const { state, weightsFor } = F1.engine;
  const { live, family, finite, placeText, pointsText, columns, dnfReason, routes } = F1.race;

  const VIEW_KEY = "race-results";  // выбранный вид помнится во вкладке
  const ROW_H = 24;                 // высота строки вида «старт → финиш»

  // ---------- подписи ----------
  function expectationText() {
    const exp = (meta && meta.race_analysis && meta.race_analysis.expectation) || {};
    const err = exp.error || {};
    const checks = [];
    if (finite(err.grid)) checks.push(L(`${num(err.grid, 2)} у «финиш = старт»`, `${num(err.grid, 2)} for “finish = grid”`));
    if (finite(err.exp_pos)) checks.push(L(`${num(err.exp_pos, 2)} у прежней оценки по уровню машины`,
      `${num(err.exp_pos, 2)} for the old car-level estimate`));
    const accuracy = finite(err.finish)
      ? L(`Промахивается в среднем на ${num(err.finish, 2)} места${checks.length ? ` (против ${checks.join(" и ")})` : ""}.`,
        `It misses by ${num(err.finish, 2)} places on average${checks.length ? ` (${checks.join(", ")})` : ""}.`)
      : "";
    return L(
      `Ожидание — где в среднем финишируют машины такого же уровня с такого же места на старте: ориентир по ` +
      `машине и старту, а не прогноз для пилота. ${accuracy}`,
      `The expectation is where cars of the same level from the same grid slot usually finish: a car-and-grid ` +
      `benchmark, not a forecast for the driver. ${accuracy}`);
  }

  const gridOf = (row, C) => (row[C.grid] > 0 ? row[C.grid] : null);
  // Новое ожидание — по уровню машины и старту; у старых файлов (без поля) остаётся прежнее.
  const expectedOf = (row, C) => (C.exp_finish !== undefined ? row[C.exp_finish] : row[C.exp_pos]);

  // Фраза под именем: прибавка со старта и дуэль с напарником, у сошедших — причина и круг.
  function whyText(data, race, row, C, index) {
    const finish = row[C.finish];
    if (!finite(finish)) {
      if (row[C.category] === "disqualified") return L("дисквалификация", "disqualified");
      const laps = race.laps && race.laps.pos ? (race.laps.pos[index] || []).length : 0;
      return L(`сход: ${dnfReason(row, C)}`, `retired: ${dnfReason(row, C)}`) +
        (laps ? L(` · круг ${laps}`, ` · lap ${laps}`) : "");
    }
    const bits = [];
    const grid = gridOf(row, C);
    const gain = finite(grid) ? grid - finish : 0;
    if (grid == null) bits.push(L("старт из боксов", "pit-lane start"));
    else if (Math.abs(gain) >= 3) bits.push(L(`${signed(gain, 0)} со старта`, `${signed(gain, 0)} from the grid`));
    const mate = race.rows.findIndex((other, k) => k !== index && other[C.team] === row[C.team]);
    if (mate >= 0) {
      const other = race.rows[mate];
      const who = family(data.drivers[other[C.driver]]);
      const ahead = !finite(other[C.finish]) || finish < other[C.finish];
      bits.push(ahead ? L(`впереди напарника (${who})`, `ahead of ${who}`) : L(`позади напарника (${who})`, `behind ${who}`));
    }
    return bits.join(" · ") || L("удержал место", "held position");
  }

  // Полная фраза об ожидании — в расшифровке строки.
  function expectationNote(row, C) {
    const rank = row[C.car_rank];
    const carExp = row[C.exp_car];
    const expected = expectedOf(row, C);
    const grid = gridOf(row, C);
    const finish = row[C.finish];
    if (!finite(rank) || !finite(carExp) || !finite(expected)) {
      return C.exp_finish !== undefined
        ? L("Нет ожидания: нет данных о темпе машины.", "No expectation: no car pace data.") : "";
    }
    const from = finite(grid)
      ? L(`со старта ${int(grid)} — около ${num(expected, 1)}-го места`, `from grid ${int(grid)} — about ${num(expected, 1)}`)
      : L(`из боксов — около ${num(expected, 1)}-го места`, `from the pit lane — about ${num(expected, 1)}`);
    const delta = expected - finish;
    let result;
    if (!finite(finish)) result = L("сход", "retired");
    else if (Math.abs(delta) < 0.05) {
      result = L(`финиш ${int(finish)} — ровно по ожиданию`, `finish ${int(finish)} — right on the expectation`);
    } else {
      result = L(`финиш ${int(finish)} — на ${num(Math.abs(delta), 1)} места ${delta > 0 ? "лучше" : "хуже"} ожидания`,
        `finish ${int(finish)} — ${num(Math.abs(delta), 1)} places ${delta > 0 ? "better" : "worse"} than expected`);
    }
    return L(`Машина ${int(rank)}-я по уровню (темп этого и соседних этапов с поправкой на пилотов): ` +
      `такие финишируют около ${num(carExp, 1)}-го места; ${from}; ${result}.`,
      `The ${ord(Math.round(rank))} car by level (pace of this and neighbouring rounds adjusted for the drivers): ` +
      `such cars finish about ${num(carExp, 1)}; ${from}; ${result}.`);
  }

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
      const info = groupsMeta.find((item) => item.id === id) || { id, name: id, about: "" };
      const score = Math.max(0, Math.min(100, 50 + 15 * value));
      const zero = !(Number(weights[id]) > 0);
      const row = el("div", `gbar${zero ? " zero" : ""}`);
      row.title = (info.about ? `${info.name}: ${info.about}` : info.name) +
        (zero ? L(" (сейчас в итог не входит)", " (not in the total now)") : "");
      const d = Math.max(-50, Math.min(50, 15 * value));
      const track = el("div", "gtrack");
      track.setAttribute("role", "img");
      track.setAttribute("aria-label", `${info.name}: ${int(score)}`);
      const fill = el("div", `gfill ${d >= 0 ? "pos" : "neg"}`);
      fill.style.left = `${d >= 0 ? 50 : 50 + d}%`;
      fill.style.width = `${Math.abs(d)}%`;
      track.append(fill);
      row.append(el("span", "gname", info.name), track, el("span", "gval", int(score)));
      box.append(row);
      shown += 1;
    });
    if (!shown) box.append(el("p", "hint muted", L("Нет данных по группам.", "No group data.")));
    return box;
  }

  // ---------- шкала «старт — ожидание — финиш» ----------
  function lastPlace(race, index) {
    const laps = race.laps && race.laps.pos ? race.laps.pos[index] : null;
    if (laps) for (let k = laps.length - 1; k >= 0; k -= 1) if (finite(laps[k])) return laps[k];
    return null;
  }

  function placeTrack(data, race, row, C, index, maxPos) {
    const percent = (pos) => ((Math.max(1, Math.min(maxPos, pos)) - 1) / (maxPos - 1)) * 100;
    const grid = gridOf(row, C);
    const expected = expectedOf(row, C);
    const finish = row[C.finish];
    const track = el("div", "rt-track");
    const mark = (cls, value) => {
      if (!finite(value)) return;
      const node = el("span", `rt-mark ${cls}`);
      node.style.left = `${percent(value)}%`;
      track.append(node);
    };
    if (finite(grid) && finite(finish) && grid !== finish) {
      const from = percent(Math.min(grid, finish));
      const move = el("span", `rt-move ${finish < grid ? "up" : "down"}`);
      move.style.left = `${from}%`;
      move.style.width = `${percent(Math.max(grid, finish)) - from}%`;
      track.append(move);
    }
    mark("grid", grid);
    mark("exp", expected);
    if (finite(finish)) mark("finish", finish);
    else mark("dnf", lastPlace(race, index));
    const bits = [];
    if (finite(grid)) bits.push(L(`Старт ${placeText(grid)}`, `Grid ${placeText(grid)}`));
    if (finite(expected)) bits.push(L(`ожидание ${num(expected, 1)}`, `expected ${num(expected, 1)}`));
    bits.push(finite(finish) ? L(`финиш ${placeText(finish)}`, `finish ${placeText(finish)}`) : L("сход", "DNF"));
    track.title = bits.join(" · ");
    track.setAttribute("role", "img");
    track.setAttribute("aria-label", track.title);
    return track;
  }

  function trackLegend() {
    const key = el("div", "rt-key");
    const item = (cls, text) => {
      const node = el("span", "rt-key-item");
      node.append(el("span", `rt-key-mark ${cls}`), text);
      key.append(node);
    };
    item("grid", L("старт", "grid"));
    item("exp", L("ожидание (машина и старт)", "expected (car and grid)"));
    item("finish", L("финиш", "finish"));
    item("dnf", L("сход", "DNF"));
    item("up", L("отыграл", "gained"));
    item("down", L("потерял", "lost"));
    return key;
  }

  // ---------- карточка ----------
  function resultsCard(data, race, scores) {
    const C = columns(data);
    const card = el("section", "card race-results");
    const head = el("div", "card-head");
    const body = el("div", "rt-body");
    let view = store.load(VIEW_KEY, "table") === "slope" ? "slope" : "table";
    const switcher = segmented([["table", L("Таблица", "Table")], ["slope", L("Старт → финиш", "Grid → finish")]], view,
      (id) => { view = id; store.save(VIEW_KEY, id); draw(); }, L("Вид итогов", "Results view"));
    head.append(el("h2", null, L("Итоги и оценки за гонку", "Results and race scores")), switcher.box);
    card.append(head, body);

    let maxPos = race.rows.length;
    for (const row of race.rows) {
      for (const value of [row[C.grid], row[C.finish], expectedOf(row, C)]) if (finite(value) && value > maxPos) maxPos = Math.ceil(value);
    }
    maxPos = Math.max(2, maxPos);

    let current = null;
    const nodes = new Map();

    function setCurrent(id, remember) {
      current = id;
      live.openDriver = id;
      state.race.driver = id;
      if (remember) {
        routes.write();
        if (live.progressSync) live.progressSync();
      }
    }
    function choose(id) {
      setCurrent(current === id ? null : id, true);
      if (view === "table") syncRows();
      else drawSlope();
    }
    function syncRows() {
      for (const [id, node] of nodes) {
        const on = id === current;
        node.row.classList.toggle("selected", on);
        if (on && !node.more.dataset.built) {
          node.more.append(groupsBlock(data, node.g));
          const note = expectationNote(node.data, C);
          if (note) node.more.append(el("p", "hint", note));
          node.more.dataset.built = "1";
        }
        node.more.hidden = !on;
      }
    }

    function drawTable() {
      nodes.clear();
      const table = el("div", "rt");
      table.setAttribute("role", "table");
      const headRow = el("div", "rt-row rt-head");
      headRow.setAttribute("role", "row");
      const cell = (cls, text, title) => {
        const node = el("span", cls, text);
        node.setAttribute("role", "columnheader");
        if (title) node.title = title;
        headRow.append(node);
      };
      cell("rt-pos", L("Место", "Pos"));
      cell("rt-who", L("Пилот", "Driver"));
      cell("rt-col", L("Старт · ожидание · финиш", "Start · expected · finish"),
        L("Квадрат — старт, кольцо — ожидание, точка — финиш", "Square — grid, ring — expected, dot — finish"));
      cell("rt-points", L("Очки", "Pts"));
      cell("rt-score", L("Оценка", "Race score"), L("50 — средняя гонка сезона при текущих весах",
        "50 is an average race of the season at the current weights"));
      table.append(headRow);

      race.rows.forEach((row, i) => {
        const id = data.drivers[row[C.driver]];
        const team = data.teams[row[C.team]];
        const place = row[C.finish];
        const score = scores[i];
        const line = el("div", "rt-row");
        line.setAttribute("role", "row");
        line.tabIndex = 0;
        line.dataset.driver = id;

        const pos = el("span", `rt-pos${place == null ? " dnf" : place <= 3 ? ` p${place}` : ""}`,
          place == null ? L("сход", "DNF") : int(place));
        if (place == null) pos.title = dnfReason(row, C);
        const who = el("div", "rt-who");
        const stripe = el("span", "stripe");
        const color = teamColor(team);
        if (color) stripe.style.background = color;
        const text = el("div", "rt-text");
        const label = el("span", "rt-name", name(id));
        if (row[C.partial]) label.append(el("span", "badge", L("по части гонки", "part race")));
        text.append(label, el("span", "rt-why", whyText(data, race, row, C, i)));
        who.append(stripe, text);
        const col = el("div", "rt-col");
        col.append(placeTrack(data, race, row, C, i, maxPos));
        const points = el("span", "rt-points", row[C.points] == null ? "—" : pointsText(row[C.points]));
        const value = el("div", "rt-score");
        if (score == null) value.append(el("span", "rt-val", "—"));
        else {
          const bar = meter(score, L(`Оценка ${name(id)}: ${int(score)} из 100`, `Rating for ${name(id)}: ${int(score)} of 100`), null, "thin");
          if (score < 50) bar.classList.add("low");
          value.append(bar, el("span", "rt-val", num(score, 0)));
        }
        line.append(pos, who, col, points, value);
        const more = el("div", "rt-more");
        more.hidden = true;
        line.addEventListener("click", () => choose(id));
        line.addEventListener("keydown", (event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            choose(id);
          }
        });
        nodes.set(id, { row: line, more, g: (race.g || [])[i] || [], data: row });
        table.append(line, more);
      });
      body.replaceChildren(table, trackLegend(), el("p", "hint", expectationText()),
        el("p", "hint muted", L("Нажмите на строку — расшифровка по группам.", "Click a row for the group breakdown.")));
      syncRows();
    }

    // Линии «старт → финиш»: слева порядок на старте, справа — на финише; сошедшие — пунктиром.
    function drawSlope() {
      const n = race.rows.length;
      const byGrid = race.rows.map((row, i) => i).sort((a, b) => (gridOf(race.rows[a], C) ?? 99) - (gridOf(race.rows[b], C) ?? 99));
      const leftAt = new Map(byGrid.map((i, at) => [i, at]));
      const box = el("div", "slope");
      box.style.height = `${n * ROW_H}px`;
      const left = el("div", "slope-side");
      const middle = el("div", "slope-lines");
      const right = el("div", "slope-side right");
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "0 0 100 100");
      svg.setAttribute("preserveAspectRatio", "none");
      const label = (i, at, place) => {
        const id = data.drivers[race.rows[i][C.driver]];
        const button = el("button", "slope-name", null);
        button.type = "button";
        button.style.top = `${at * ROW_H}px`;
        if (current && current !== id) button.classList.add("dim");
        button.append(el("span", "slope-place", place), el("span", null, family(id)));
        button.addEventListener("click", () => choose(id));
        return button;
      };
      byGrid.forEach((i, at) => left.append(label(i, at, gridOf(race.rows[i], C) == null ? "—" : int(gridOf(race.rows[i], C)))));
      race.rows.forEach((row, i) => {
        const id = data.drivers[row[C.driver]];
        const out = row[C.finish] == null;
        right.append(label(i, i, out ? L("сход", "DNF") : int(row[C.finish])));
        const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
        line.setAttribute("x1", "0");
        line.setAttribute("x2", "100");
        line.setAttribute("y1", String(((leftAt.get(i) + 0.5) / n) * 100));
        line.setAttribute("y2", String(((i + 0.5) / n) * 100));
        line.setAttribute("stroke", out ? "var(--negative)" : teamColor(data.teams[row[C.team]]) || "var(--tick)");
        line.setAttribute("stroke-width", current === id ? "3.5" : "2");
        line.setAttribute("stroke-opacity", current && current !== id ? "0.12" : "0.9");
        line.setAttribute("vector-effect", "non-scaling-stroke");
        if (out) line.setAttribute("stroke-dasharray", "4 4");
        svg.append(line);
      });
      middle.append(svg);
      box.append(left, middle, right);
      const top = el("div", "slope-head");
      top.append(el("span", null, L("СТАРТ", "GRID")), el("span"), el("span", null, L("ФИНИШ", "FINISH")));
      body.replaceChildren(top, box, el("p", "hint", L("Нажмите на имя, чтобы проследить одного пилота. Пунктир — сход.",
        "Click a name to follow one driver. Dashed — retired.")));
    }

    function draw() {
      if (view === "table") drawTable();
      else drawSlope();
    }
    if (live.openDriver && race.rows.some((row) => data.drivers[row[C.driver]] === live.openDriver)) current = live.openDriver;
    draw();
    return card;
  }

  F1.race = Object.assign(F1.race || {}, { groupsBlock, resultsCard });
})(window.F1 = window.F1 || {});
