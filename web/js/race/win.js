/* Шансы на победу по ходу гонки: кривые после каждого круга и проверка модели вперёд по времени. */
(function (F1) {
  "use strict";

  const { meta, num, int, pct, name, plural, teamColor, esc, palette, FONT, L, el } = F1.core;
  const { charts, live, finite, dropChart, seriesPalette, columns, selectedDriver } = F1.race;

  // Пилот на этом круге уже не в гонке (race_odds.MISSING) — линия обрывается.
  const MISSING = 255;

  // Кривая из файла сезона: пилоты и их шансы в процентах по кругам; null — кривой нет.
  function winCurve(data, race) {
    const item = race.win;
    if (!item || !item.p || !(item.drivers || []).length) return null;
    const bytes = Uint8Array.from(atob(item.p), (char) => char.charCodeAt(0));
    const laps = Number(item.laps);
    return {
      laps,
      rows: item.drivers.map((index, i) => ({
        id: data.drivers[index],
        values: Array.from(bytes.subarray(i * laps, (i + 1) * laps),
          (value) => (value === MISSING ? null : value)),
      })),
    };
  }

  // Последний шанс победителя, если он не вёл гонку к финишу: победителя назвали после финиша.
  function lateVerdict(data, race, curve) {
    const C = columns(data);
    const winner = race.rows.find((row) => row[C.finish] === 1);
    const id = winner ? data.drivers[winner[C.driver]] : null;
    const line = curve.rows.find((row) => row.id === id);
    if (!line) return null;
    const last = [...line.values].reverse().find((value) => value != null);
    return last != null && last < 50 ? { id, last } : null;
  }

  function drawWinChart(node, data, race, curve, selected) {
    const C = columns(data);
    const color = palette();
    const colors = seriesPalette();
    const teamOf = new Map();
    for (const row of race.rows) teamOf.set(data.drivers[row[C.driver]], data.teams[row[C.team]]);
    const used = new Set();
    const laps = Array.from({ length: curve.laps }, (_, i) => i + 1);
    // Выделяется пилот из списка кривых; если выбран кто-то другой, все линии рисуются в полную силу.
    const focus = curve.rows.some((row) => row.id === selected) ? selected : null;
    const series = curve.rows.map((row) => {
      let hex = teamColor(teamOf.get(row.id));
      if (!hex || used.has(hex)) hex = colors.find((value) => !used.has(value)) || colors[used.size % colors.length];
      used.add(hex);
      const highlighted = row.id === focus;
      return {
        id: row.id, name: name(row.id), type: "line", color: hex, data: row.values,
        showSymbol: false, connectNulls: false,
        lineStyle: { width: highlighted ? 3 : 2, opacity: focus && !highlighted ? 0.6 : 1, cap: "round" },
        itemStyle: { color: hex },
        z: highlighted ? 10 : 2,
        emphasis: { disabled: true },
      };
    });
    const chart = window.echarts.init(node, null, { renderer: "svg" });
    charts.push(chart);
    chart.setOption({
      animation: false,
      textStyle: { fontFamily: FONT },
      legend: { type: "scroll", top: 0, left: 0, data: series.map((item) => item.name),
        textStyle: { color: color.text2 }, itemWidth: 16, itemHeight: 8 },
      grid: { left: 4, right: 16, top: 40, bottom: 4, containLabel: true },
      tooltip: {
        trigger: "axis", confine: true, backgroundColor: color.surface, borderColor: color.border,
        textStyle: { color: color.text1, fontSize: 12 },
        axisPointer: { type: "line", lineStyle: { color: color.axis, width: 1 } },
        formatter: (params) => {
          const rows = params.filter((param) => param.value != null && param.value !== "-")
            .sort((a, b) => Number(b.value) - Number(a.value))
            .map((param) => `<div><span style="color:${param.color}">●</span> ` +
              `${esc(param.seriesName)}: <b>${pct(Number(param.value) / 100)}</b></div>`);
          const lap = params[0].dataIndex + 1;
          return `<div style="margin-bottom:4px">${L(`Круг ${lap}`, `Lap ${lap}`)}</div>` + rows.join("");
        },
      },
      xAxis: {
        type: "category", data: laps, boundaryGap: false,
        axisLine: { lineStyle: { color: color.axis } }, axisTick: { show: false },
        axisLabel: { color: color.muted, hideOverlap: true },
      },
      yAxis: { type: "value", min: 0, max: 100, interval: 25,
        axisLabel: { color: color.muted, formatter: "{value}%" },
        splitLine: { lineStyle: { color: color.grid, width: 1 } } },
      series,
    });
    node.setAttribute("role", "img");
    const people = curve.rows.map((row) => name(row.id)).join(", ");
    node.setAttribute("aria-label", L(`Шансы на победу по кругам. Показаны: ${people}.`,
      `Win chances by lap. Shown: ${people}.`));
    return chart;
  }

  // Одна строка о проверке: на сколько модель лучше простого правила и откалибрована ли; под ней —
  // таблица по точкам дистанции и калибровка. Цифры — из meta.race_analysis.win, руками не вписаны.
  function winCheckLine() {
    const win = ((meta && meta.race_analysis) || {}).win;
    const overall = (win && win.overall) || {};
    if (!win || !overall.model || !overall.gaps) return null;
    const details = el("details", "race-checks");
    const years = Array.isArray(win.seasons) ? `${win.seasons[0]}–${win.seasons[1]}` : "";
    const races = `${int(win.races)} ${plural(win.races, "гонка", "гонки", "гонок", "race", "races")}`;
    details.append(el("summary", null, L(
      `Проверка вперёд по времени (${years}, ${races}): Брайер ${num(overall.model.brier, 2)} ` +
      `против ${num(overall.gaps.brier, 2)} у правила «место и отрывы» (меньше — лучше), ` +
      `средняя ошибка калибровки — ${num(win.cal_error, 1)} п.п.`,
      `Forward-in-time check (${years}, ${races}): Brier ${num(overall.model.brier, 2)} ` +
      `vs ${num(overall.gaps.brier, 2)} for the “position and gaps” rule (lower is better), ` +
      `mean calibration error ${num(win.cal_error, 1)} pp.`)));

    const table = el("table", "race-table race-checks-table");
    const head = el("tr");
    for (const [ru, en, cls] of [["Дистанция", "Distance", ""], ["Лидер выиграл", "Leader won", "num"],
      ["Угадан победитель", "Winner guessed", "num"], ["Брайер модели", "Model Brier", "num"],
      ["«Место и отрывы»", "Position and gaps", "num"]]) head.append(el("th", cls || null, L(ru, en)));
    const thead = el("thead");
    thead.append(head);
    const tbody = el("tbody");
    for (const item of win.checks || []) {
      if (!item.model || !item.gaps || !item.leader) continue;
      const row = el("tr");
      row.append(el("td", null, pct(item.share)), el("td", "num", pct(item.leader.accuracy)),
        el("td", "num", pct(item.model.accuracy)), el("td", "num", num(item.model.brier, 2)),
        el("td", "num", num(item.gaps.brier, 2)));
      tbody.append(row);
    }
    table.append(thead, tbody);
    const wrap = el("div", "race-table-wrap");
    wrap.append(table);
    details.append(wrap);

    const bins = (win.calibration || []).filter((bin) => bin.n > 0 && bin.lo >= 0.05);
    const edge = (x) => Math.round(100 * x);
    const binText = (bin) => `${edge(bin.lo)}–${edge(bin.hi)}%: ${pct(bin.mean_p)} / ${pct(bin.freq)}`;
    if (bins.length) {
      details.append(el("p", "hint", L("Калибровка — прогноз и факт по корзинам шанса: " +
        bins.map(binText).join(", ") + ".",
        "Calibration — predicted and actual by chance bin: " +
        bins.map(binText).join(", ") + ".")));
    }
    return details;
  }

  function winCard(data, race) {
    const curve = winCurve(data, race);
    if (!curve) return null;
    const card = el("section", "race-card race-win");
    const head = el("div", "sec-head");
    head.append(el("h3", null, L("Шансы на победу по кругам", "Win chances by lap")));
    card.append(head);
    card.append(el("p", "hint", L(
      "Шанс победить после каждого круга — по тому, что известно на этом круге: места, отрывы, темп, " +
      "пит-стопы и возраст шин, уровень машины по прошлым этапам, старт. Показаны те, у кого шанс " +
      "поднимался хотя бы до 10%, и победитель.",
      "The chance of winning after each lap, from what is known by that lap: positions, gaps, pace, " +
      "pit stops and tyre age, car level over past rounds, grid. Shown are those whose chance rose to " +
      "at least 10%, and the winner.")));
    if (!window.echarts) {
      card.append(el("p", "hint muted", L("График не загрузился (нет доступа к ECharts).",
        "The chart did not load (no access to ECharts).")));
      return card;
    }
    const chartBox = el("div", "race-chart");
    card.append(chartBox);
    const late = lateVerdict(data, race, curve);
    if (late) {
      card.append(el("p", "hint", L(
        `Победителя определили после финиша: на последнем круге шанс ${name(late.id)} был ${int(late.last)}% ` +
        "(штраф, дисквалификация или решение по протоколу — их модель не знает).",
        `The winner was settled after the finish: on the last lap ${name(late.id)}'s chance was ${int(late.last)}% ` +
        "(a penalty, disqualification or a ruling in the classification — the model does not know those).")));
    }
    const checks = winCheckLine();
    if (checks) card.append(checks);

    let chart = null;
    const render = () => {
      if (chart) dropChart(chart);
      chartBox.replaceChildren();
      chart = drawWinChart(chartBox, data, race, curve, selectedDriver(data, race));
    };
    // Графику нужен настоящий размер: карточка сначала встаёт в вид, потом рисуем.
    card.init = render;
    card.sync = render;
    return card;
  }

  F1.race = Object.assign(F1.race || {}, { winCurve, lateVerdict, drawWinChart, winCheckLine, winCard });
})(window.F1 = window.F1 || {});
