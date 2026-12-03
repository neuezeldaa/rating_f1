/* Из чего сложилось место: разложение изменения позиции по компонентам (старт, обгоны, пит-стопы, сходы). */
(function (F1) {
  "use strict";

  const { int, signed, name, monoHead, L, el } = F1.core;
  const { WF_PARTS, placeText, finite, nameWithStripe, columns, selectedDriver, deltaText } = F1.race;

  function waterfallCard(data, race) {
    const C = columns(data);
    const card = el("section", "card race-wf-card");
    card.append(el("h2", null, L("Из чего сложилось место", "Where the places came from")));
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
    waterfallCard,
  });
})(window.F1 = window.F1 || {});
