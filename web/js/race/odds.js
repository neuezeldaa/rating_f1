/* Шансы на титул и Кубок: полосы «до → после», график по ходу сезона и проверки модели. */
(function (F1) {
  "use strict";

  const { DATA, meta, num, int, pct, ord, name, teamColor, gpName, esc, palette, monoHead, FONT, L, el } = F1.core;
  const { charts, live, finite, teamName, dropChart, seriesPalette, nameWithStripe, columns } = F1.race;

  // Место этапа по значимости в сезоне: у пилотов — по указателю DATA.races, у команд — по
  // значимости из загруженного файла сезона (в указателе лежит только значимость пилотов).
  function significanceRank(key, round, kind, data) {
    const list = kind === "drivers"
      ? ((DATA.races || {})[String(key)] || []).map((item) => [Number(item[0]), item[3]])
      : ((data && data.races) || []).map((item) => [Number(item.round), item.sig ? item.sig.teams : null]);
    const values = list.map(([, value]) => value).filter(finite).map(Number);
    const current = list.find(([value]) => value === Number(round));
    if (!current || !finite(current[1])) return null;
    return { rank: 1 + values.filter((value) => value > Number(current[1])).length, n: values.length };
  }

  // Таблица калибровки модели шансов: корзины шанса, число случаев, средний прогноз и факт.
  // Нужна и в карточке шансов, и в блоке «Как считается»; цифры — из meta.race_analysis.backtest.
  function calibrationTable() {
    const analysis = meta && meta.race_analysis;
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
        el("td", null, `${pct(bin.lo)}–${pct(bin.hi)}`),
        el("td", "num", int(bin.n)),
        el("td", "num", pct(bin.mean_p)),
        el("td", "num", pct(bin.freq)));
      tbody.append(tr);
    }
    table.append(tbody);
    wrap.append(table);
    return wrap;
  }

  // Одна строка о проверках модели шансов; раскрывается таблицей калибровки.
  function oddsCheckLine() {
    const analysis = meta && meta.race_analysis;
    const backtest = analysis && analysis.backtest;
    if (!backtest || !finite(backtest.model) || !finite(backtest.rule)) return null;
    const details = el("details", "race-checks");
    details.append(el("summary", null, L(
      `Проверки модели: Брайер ${num(backtest.model, 2)} против ${num(backtest.rule, 2)} у правила ` +
      `«лидер станет чемпионом»; калибровка — ${num(backtest.cal_error, 1)} п.п.`,
      `Model checks: Brier ${num(backtest.model, 2)} vs ${num(backtest.rule, 2)} for the ` +
      `“leader becomes champion” rule; calibration — ${num(backtest.cal_error, 1)} pp.`)));
    const calibration = calibrationTable();
    if (calibration) details.append(calibration);
    const quarters = (backtest.quarters || []).filter((quarter) => finite(quarter.brier_model));
    if (quarters.length) {
      details.append(el("p", "hint", L("Брайер по четвертям сезона (модель / правило): " +
        quarters.map((quarter) => `${quarter.quarter}: ${num(quarter.brier_model, 2)} / ` +
          `${num(quarter.brier_rule, 2)}`).join(", ") + ".",
        "Brier by quarter of the season (model / rule): " +
        quarters.map((quarter) => `${quarter.quarter}: ${num(quarter.brier_model, 2)} / ` +
          `${num(quarter.brier_rule, 2)}`).join(", ") + ".")));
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
    const color = palette();
    const label = (index) => (kind === "teams" ? teamName(data.teams[index]) : name(data.drivers[index]));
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
    const percent = (value) => `${num(value, 1)}%`;
    chart.setOption({
      animation: false,
      textStyle: { fontFamily: FONT },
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
              `${esc(param.seriesName)}: <b>${percent(param.value)}</b></div>`);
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

  const escRound = (key, round) => `${gpName(key, round)} · ${L(`${round}-й этап`, `round ${round}`)}`;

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
    const labelOf = (kind, index) => (kind === "teams" ? teamName(data.teams[index]) : name(data.drivers[index]));
    let kind = "drivers";

    const render = () => {
      if (live.oddsChart) dropChart(live.oddsChart);
      body.replaceChildren();
      const sig = race.sig ? race.sig[kind] : null;
      const what = kind === "drivers" ? L("на титул", "title") : L("на Кубок", "constructors'");
      let line = sig == null
        ? L("Значимость этапа не посчитана.", "The round's significance was not computed.")
        : L(`Этап перераспределил ${pct(sig)} шансов ${what}.`,
          `The round moved ${pct(sig)} of the ${what} chances.`);
      const rank = significanceRank(key, race.round, kind, data);
      if (rank && sig != null) {
        line += " " + L(`Место этапа по значимости — ${rank.rank}-е в сезоне (из ${rank.n}).`,
          `By significance the round is ${ord(rank.rank)} of ${rank.n} in the season.`);
      }
      body.append(el("p", "hint race-odds-sig", line));

      const palette = seriesPalette();
      const used = new Set();
      const colors = new Map();
      const colorOf = (index) => {
        if (colors.has(index)) return colors.get(index);
        let hex = teamColor(teamOf(kind, index));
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
          item.title = L(`Шанс до этапа: ${pct(before)}; после: ${pct(after)}`,
            `Chance before the round: ${pct(before)}; after: ${pct(after)}`);
          const head = el("div", "race-odds-head");
          head.append(nameWithStripe(labelOf(kind, index), teamOf(kind, index)),
            el("span", "race-odds-pcts", `${pct(before)} → ${pct(after)}`));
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

      body.append(monoHead(L("Шансы по ходу сезона", "Chances through the season"),
        L("после каждого этапа", "after each round")));
      const chartBox = el("div", "race-chart");
      body.append(chartBox);
      live.oddsChart = drawOddsChart(chartBox, key, data, race, kind, colorOf, C);

      const done = (meta.season_races || {})[String(key)];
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

  F1.race = Object.assign(F1.race || {}, {
    significanceRank, calibrationTable, oddsCheckLine, drawOddsChart, escRound, oddsImpactCard,
  });
})(window.F1 = window.F1 || {});
