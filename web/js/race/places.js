/* Ожидание машины против старта и финиша и разложение изменения места по компонентам. */
(function (F1) {
  "use strict";

  const { meta, num, int, ord, signed, name, monoHead, L, el } = F1.core;
  const { WF_PARTS, placeText, finite, nameWithStripe, columns, selectedDriver, deltaText } = F1.race;

  // Ожидание места (exp_finish) — где в среднем финишируют машины такого же уровня с такого же
  // места на старте. Уровень — car_gap (темп этого и соседних ±2 этапов с поправкой на пилотов).
  // Цифры точности берутся из meta.race_analysis.expectation (их пишет пайплайн).
  // Из чего сделана модель и как проверена — в «Как считается» (method.js): здесь — суть и точность.
  function expectationText() {
    const exp = (meta && meta.race_analysis && meta.race_analysis.expectation) || {};
    const err = exp.error || {};
    const checks = [];
    if (finite(err.grid)) checks.push(L(`${num(err.grid, 2)} у «финиш = старт»`,
      `${num(err.grid, 2)} for “finish = grid”`));
    if (finite(err.exp_pos)) checks.push(L(`${num(err.exp_pos, 2)} у прежней оценки по уровню машины`,
      `${num(err.exp_pos, 2)} for the old car-level estimate`));
    const accuracy = finite(err.finish)
      ? L(`Ожидание промахивается в среднем на ${num(err.finish, 2)} места` +
        `${checks.length ? ` (против ${checks.join(" и ")})` : ""}.`,
      `On average the expectation misses by ${num(err.finish, 2)} places` +
        `${checks.length ? ` (${checks.join(", ")})` : ""}.`)
      : "";
    return L(
      "Ожидание — где в среднем финишируют машины такого же уровня с такого же места на старте. " +
      `${accuracy} Это ориентир по машине и старту, а не прогноз для пилота. ` +
      "Сортировка — по финишу, сходы — внизу.",
      "The expectation is where cars of the same level from the same grid slot usually finish. " +
      `${accuracy} It is a car-and-grid benchmark, not a forecast for the driver. ` +
      "Sorted by finish, retirements at the bottom.");
  }

  function expectedCard(data, race) {
    const C = columns(data);
    const card = el("section", "race-card race-ev");
    card.append(el("h3", null, L("Ожидание и факт", "Expectation and result")));
    card.append(el("p", "hint", expectationText()));
    if (!race.rows.length) {
      card.append(el("p", "hint muted", L("Пилоты в данных не найдены.", "No drivers in the data.")));
      return card;
    }

    let maxPos = race.rows.length;
    for (const row of race.rows) {
      for (const value of [row[C.grid], row[C.finish], row[C.exp_pos], row[C.exp_finish]]) {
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
      // Новое ожидание — по уровню машины и старту; у старых файлов (без поля) остаётся прежнее.
      const hasExpectation = C.exp_finish !== undefined;
      const expected = hasExpectation ? row[C.exp_finish] : row[C.exp_pos];
      const finish = row[C.finish];
      const node = el("div", "race-ev-row");
      node.dataset.driver = id;
      node.append(nameWithStripe(name(id), team, "race-ev-name"));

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
        ? L(`Ожидание: ${num(expected, 1)}`, `Expected: ${num(expected, 1)}`) : "");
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

      // Расшифровка отметки: из чего сложилось ожидание и насколько финиш лучше или хуже него.
      const rank = row[C.car_rank];
      const carExp = row[C.exp_car];
      if (finite(rank) && finite(carExp) && finite(expected)) {
        const from = finite(grid)
          ? L(`со старта ${int(grid)} — около ${num(expected, 1)}-го места`,
            `from grid ${int(grid)} — about ${num(expected, 1)}`)
          : L(`из боксов — около ${num(expected, 1)}-го места`,
            `from the pit lane — about ${num(expected, 1)}`);
        const delta = expected - finish;
        let result;
        if (!finite(finish)) {
          result = L("сход", "retired");
        } else if (Math.abs(delta) < 0.05) {
          result = L(`финиш ${int(finish)} — ровно по ожиданию`,
            `finish ${int(finish)} — right on the expectation`);
        } else {
          result = L(`финиш ${int(finish)} — на ${num(Math.abs(delta), 1)} места ` +
            `${delta > 0 ? "лучше" : "хуже"} ожидания`,
          `finish ${int(finish)} — ${num(Math.abs(delta), 1)} places ` +
            `${delta > 0 ? "better" : "worse"} than expected`);
        }
        // Строка — коротко, полная фраза — в подсказке (и для скринридеров).
        const note = el("div", "race-ev-note", L(
          `машина ${int(rank)}-я → ~${num(carExp, 1)} · ` +
          `${finite(grid) ? `старт ${int(grid)}` : "боксы"} → ~${num(expected, 1)}`,
          `${ord(Math.round(rank))} car → ~${num(carExp, 1)} · ` +
          `${finite(grid) ? `grid ${int(grid)}` : "pit lane"} → ~${num(expected, 1)}`));
        if (finite(finish)) {
          note.append(" · ", L(`финиш ${int(finish)} `, `finish ${int(finish)} `),
            el("span", `race-delta ${Math.abs(delta) < 0.05 ? "flat" : delta > 0 ? "up" : "down"}`,
              Math.abs(delta) < 0.05 ? "=" : signed(delta, 1)));
        }
        const full = L(
          `Машина ${int(rank)}-я по уровню (темп этого и соседних этапов с поправкой на пилотов): ` +
          `такие финишируют около ${num(carExp, 1)}-го места; ${from}; ${result}.`,
          `The ${ord(Math.round(rank))} car by level (pace of this and neighbouring rounds adjusted ` +
          `for the drivers): such cars finish about ${num(carExp, 1)}; ${from}; ${result}.`);
        note.title = full;
        note.setAttribute("aria-label", full);
        node.append(note);
      } else if (hasExpectation) {
        // Машина без car_gap: ожидания нет, так и говорим, а не подставляем прежнее.
        node.append(el("div", "race-ev-note", L("Нет ожидания: нет данных о темпе машины.",
          "No expectation: no car pace data.")));
      }

      const bits = [];
      if (finite(grid)) bits.push(L(`Старт ${placeText(grid)}`, `Grid ${placeText(grid)}`));
      if (finite(expected)) bits.push(L(`ожидание ${num(expected, 1)}`, `expected ${num(expected, 1)}`));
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
      head.append(nameWithStripe(name(selected), data.teams[row[C.team]]));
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
          total = L(`${start} → финиш ${placeText(finish)} (${signed(grid - finish, 0)}).`,
            `${start} → finish ${placeText(finish)} (${signed(grid - finish, 0)}).`);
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

      body.append(monoHead(L("Все пилоты", "All drivers"), L("компоненты разложения", "the breakdown components")));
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
        nameCell.append(nameWithStripe(name(id), data.teams[gridRow[C.team]], "race-wf-name"));
        const grid = gridRow[C.grid];
        tr.append(nameCell,
          el("td", "num", finite(grid) && grid >= 1 ? int(grid) : L("боксы", "pits")));
        const values = (race.waterfall || [])[i] || [];
        for (let k = 0; k < 6; k += 1) tr.append(cell(values[k]));
        const finish = gridRow[C.finish];
        const finishCell = el("td", "num");
        if (finite(finish)) finishCell.textContent = int(finish);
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

  F1.race = Object.assign(F1.race || {}, {
    expectedCard, waterfallCard,
  });
})(window.F1 = window.F1 || {});
